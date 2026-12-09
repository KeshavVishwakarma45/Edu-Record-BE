import { jest } from '@jest/globals';
import { Student } from '../src/modules/students/student.model.js';
import { File } from '../src/modules/files/file.model.js';
import { Institute } from '../src/modules/institutes/institute.model.js';
import { uploadPhoto } from '../src/modules/students/student.service.js';
import { save, remove } from '../src/utils/storage.js';
import { CATEGORIES } from '../src/constants/categories.js';
import { GENDERS } from '../src/constants/genders.js';
import { startDb, stopDb } from './helpers/db.js';
import { createWorld } from './helpers/fixtures.js';
import fsp from 'node:fs/promises';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
let world;
let student;
const storedFiles = [];

const scope = () => ({
  tenantId: world.tenantId,
  instituteId: world.institutes.ssism._id,
});

async function createStoredImage(name) {
  const req = { scope: scope(), user: { id: world.users.ssismAdmin._id } };
  const file = await save(req, {
    buffer: PNG,
    mimetype: 'image/png',
    size: PNG.length,
    originalname: name,
  });
  storedFiles.push(file);
  return file;
}

beforeAll(async () => {
  await startDb();
  world = await createWorld();
  student = await Student.create({
    ...scope(),
    universityId: world.affiliations.SSISM.universityId,
    courseId: world.courses.SSISM._id,
    scholarNo: 'PHOTO-SAFE-001',
    name: 'Photo Safety Student',
    fatherName: 'Parent Name',
    dob: new Date('2005-01-01'),
    gender: GENDERS.FEMALE,
    category: CATEGORIES.GEN,
    admissionDate: new Date('2023-07-01'),
  });
});

afterAll(async () => {
  const remaining = await File.find({ ...scope() });
  for (const file of remaining) await remove(file).catch(() => {});
  await stopDb();
});

test('does not delete an old student photo that is also institute branding', async () => {
  const oldPhoto = await createStoredImage('shared-logo.png');
  await Student.updateOne({ ...scope(), _id: student._id }, { $set: { photo: oldPhoto._id } });
  await Institute.updateOne(
    { tenantId: world.tenantId, _id: world.institutes.ssism._id },
    { $set: { logo: oldPhoto._id } },
  );

  const req = { scope: scope(), user: { id: world.users.ssismAdmin._id } };
  const updated = await uploadPhoto(req, student._id, {
    buffer: PNG,
    mimetype: 'image/png',
    size: PNG.length,
    originalname: 'new-student-photo.png',
  });

  expect(String(updated.photo)).not.toBe(String(oldPhoto._id));
  expect(await File.exists({ ...scope(), _id: oldPhoto._id })).not.toBeNull();
  await Institute.updateOne(
    { tenantId: world.tenantId, _id: world.institutes.ssism._id },
    { $set: { logo: null } },
  );
});

test('deletes an unreferenced old image after a successful photo replacement', async () => {
  const oldPhoto = await createStoredImage('replace-me.png');
  await Student.updateOne({ ...scope(), _id: student._id }, { $set: { photo: oldPhoto._id } });

  const req = { scope: scope(), user: { id: world.users.ssismAdmin._id } };
  await uploadPhoto(req, student._id, {
    buffer: PNG,
    mimetype: 'image/png',
    size: PNG.length,
    originalname: 'replacement.png',
  });

  expect(await File.exists({ ...scope(), _id: oldPhoto._id })).toBeNull();
});

test('removes the uploaded disk file when File.create fails', async () => {
  const req = {
    scope: scope(),
    user: { id: world.users.ssismAdmin._id },
  };

  const writeSpy = jest.spyOn(fsp, 'writeFile');
  const createSpy = jest
    .spyOn(File, 'create')
    .mockRejectedValueOnce(new Error('Simulated database failure'));

  try {
    await expect(
      save(req, {
        buffer: PNG,
        mimetype: 'image/png',
        size: PNG.length,
        originalname: 'failed-upload.png',
      }),
    ).rejects.toThrow('Simulated database failure');

    const writtenPath = writeSpy.mock.calls[0][0];

    await expect(fsp.access(writtenPath)).rejects.toMatchObject({
      code: 'ENOENT',
    });

    expect(createSpy).toHaveBeenCalledTimes(1);
  } finally {
    writeSpy.mockRestore();
    createSpy.mockRestore();
  }
});
