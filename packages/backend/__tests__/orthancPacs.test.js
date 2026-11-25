import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { buildDicomFile } from './fixtures/dicom.js';

const mockLookup = jest.fn();
const mockUploadInstance = jest.fn();
jest.unstable_mockModule(new URL('../src/services/OrthancClient.js', import.meta.url).href, () => ({
  default: {
    lookup: mockLookup,
    uploadInstance: mockUploadInstance,
  },
}));

const { default: OrthancPacs } = await import('#services/OrthancPacs');
const file = buildDicomFile();

beforeEach(() => {
  jest.clearAllMocks();
  mockLookup.mockResolvedValue([]);
});

describe('Orthanc no-overwrite 归档', () => {
  it('hasInstance 仅将 Instance 类型视为已存在', async () => {
    mockLookup.mockResolvedValueOnce([{ ID: 'study-1', Type: 'Study' }]);
    expect(await OrthancPacs.hasInstance(file.sopInstanceUid)).toBe(false);

    mockLookup.mockResolvedValueOnce([{ ID: 'instance-1', Type: 'Instance' }]);
    expect(await OrthancPacs.hasInstance(file.sopInstanceUid)).toBe(true);
  });

  it('上传前发现重复 SOP UID 时不调用上传', async () => {
    mockLookup.mockResolvedValue([{ ID: 'instance-1', Type: 'Instance' }]);
    await expect(OrthancPacs.store(file.buffer, { overwrite: false }))
      .rejects.toMatchObject({ code: 'DUPLICATE_DICOM_INSTANCE', status: 409 });
    expect(mockUploadInstance).not.toHaveBeenCalled();
  });

  it('查重后的并发 409 冲突统一为重复实例错误', async () => {
    mockUploadInstance.mockRejectedValue(Object.assign(new Error('Conflict'), { status: 409 }));
    await expect(OrthancPacs.store(file.buffer, { overwrite: false }))
      .rejects.toMatchObject({ code: 'DUPLICATE_DICOM_INSTANCE', status: 409 });
    expect(mockUploadInstance).toHaveBeenCalledTimes(1);
  });

  it('AlreadyStored 响应不会覆盖已有实例', async () => {
    mockUploadInstance.mockResolvedValue({ ID: 'instance-1', Status: 'AlreadyStored' });
    await expect(OrthancPacs.store(file.buffer, { overwrite: false }))
      .rejects.toMatchObject({ code: 'DUPLICATE_DICOM_INSTANCE', status: 409 });
  });
});
