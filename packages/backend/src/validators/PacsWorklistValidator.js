import { validateWorklist } from '#services/PacsWorkflowService';
import { validateMpps } from '#services/PacsWorkflowService';

export class PacsWorklistValidator {
  static create(body = {}) {
    return validateWorklist(body, { partial: false });
  }

  static update(body = {}) {
    return validateWorklist(body, { partial: true });
  }

  static status(body = {}) {
    if (!body || typeof body.status !== 'string' || !body.status.trim()) throw new Error('status 不能为空');
    return { status: body.status.trim() };
  }

  static mppsCreate(body = {}) {
    return validateMpps(body);
  }
}

export default PacsWorklistValidator;
