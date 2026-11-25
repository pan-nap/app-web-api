import net from 'node:net';
import DIMSE from 'dcmjs-dimse';
import { workflowConfig } from '#config/workflow';
import { PacsWorkflowService } from '#services/PacsWorkflowService';

const { Scp, Dataset, responses, constants } = DIMSE;
const MPPS_SOP_CLASS = constants.SopClass.ModalityPerformedProcedureStep;
const ACCEPTED_TRANSFER_SYNTAXES = new Set([
  constants.TransferSyntax.ImplicitVRLittleEndian,
  constants.TransferSyntax.ExplicitVRLittleEndian,
]);

const value = (dataset, keyword) => dataset?.getElement(keyword);
const scalar = (input) => Array.isArray(input) ? input[0] : input;

export function extractMppsDataset(request) {
  const dataset = request.getDataset();
  if (!dataset) throw new Error('MPPS 请求缺少 Dataset');
  const elements = dataset.getElements();
  const performedSeries = Array.isArray(elements.PerformedSeriesSequence)
    ? elements.PerformedSeriesSequence.map(sequenceItem)
    : [];
  const result = {
    sopInstanceUid: scalar(value(dataset, 'SOPInstanceUID')),
    status: value(dataset, 'PerformedProcedureStepStatus'),
    studyInstanceUid: scalar(value(dataset, 'StudyInstanceUID')),
    accessionNumber: value(dataset, 'AccessionNumber'),
    performedSeries,
    performedInstances: performedSeries.flatMap((series) => series.performedInstances || []),
    startedAt: value(dataset, 'PerformedProcedureStepStartDateTime'),
    endedAt: value(dataset, 'PerformedProcedureStepEndDateTime'),
  };
  for (const field of ['studyInstanceUid', 'accessionNumber', 'startedAt', 'endedAt']) {
    if (result[field] === '') result[field] = undefined;
  }
  return result;
}

function sequenceItem(item) {
  const dataset = new Dataset(item);
  const instances = Array.isArray(item.ReferencedImageSequence)
    ? item.ReferencedImageSequence.map((instance) => ({
      sopClassUid: instance.ReferencedSOPClassUID,
      sopInstanceUid: instance.ReferencedSOPInstanceUID,
      instanceNumber: instance.InstanceNumber,
    }))
    : [];
  return {
    seriesInstanceUid: value(dataset, 'SeriesInstanceUID'),
    performingPhysicianName: value(dataset, 'PerformingPhysicianName'),
    seriesDescription: value(dataset, 'SeriesDescription'),
    performedInstances: instances,
  };
}

class WorkflowScp extends Scp {
  constructor(socket, opts) {
    super(socket, opts);
    this.association = null;
    this.workflow = opts?.customOptions?.workflow || new PacsWorkflowService();
    this.aeTitle = opts?.customOptions?.aeTitle || workflowConfig.mpps.aeTitle;
  }

  associationRequested(association) {
    this.association = association;
    if (association.getCalledAeTitle().trim() !== this.aeTitle) {
      this.sendAssociationReject(
        constants.RejectResult.Permanent,
        constants.RejectSource.ServiceUser,
        constants.RejectReason.CalledAeNotRecognized
      );
      return;
    }
    let supported = false;
    for (const { id } of association.getPresentationContexts()) {
      const context = association.getPresentationContext(id);
      if (context.getAbstractSyntaxUid() !== MPPS_SOP_CLASS) {
        context.setResult(constants.PresentationContextResult.RejectAbstractSyntaxNotSupported);
        continue;
      }
      supported = true;
      const syntax = context.getTransferSyntaxUids().find((item) => ACCEPTED_TRANSFER_SYNTAXES.has(item));
      context.setResult(
        syntax ? constants.PresentationContextResult.Accept : constants.PresentationContextResult.RejectTransferSyntaxesNotSupported,
        syntax
      );
    }
    if (!supported) {
      this.sendAssociationReject(
        constants.RejectResult.Permanent,
        constants.RejectSource.ServiceProviderPresentation,
        constants.RejectReason.ApplicationContextNotSupported
      );
      return;
    }
    this.sendAssociationAccept();
  }

  associationReleaseRequested() {
    this.sendAssociationReleaseResponse();
  }

  abort() {}

  async nCreateRequest(request, callback) {
    await this.handleNRequest(request, callback, responses.NCreateResponse, 'create');
  }

  async nSetRequest(request, callback) {
    await this.handleNRequest(request, callback, responses.NSetResponse, 'set');
  }

  async handleNRequest(request, callback, ResponseClass, operation) {
    let status = constants.Status.Success;
    let comment = '';
    try {
      const sopClassUid = operation === 'set'
        ? request.getRequestedSopClassUid() || request.getAffectedSopClassUid()
        : request.getAffectedSopClassUid() || request.getRequestedSopClassUid();
      if (sopClassUid !== MPPS_SOP_CLASS) throw this.error('SOP Class 不是 MPPS', constants.Status.NoSuchSopClass);
      const accepted = this.association?.getAcceptedPresentationContextFromRequest(request);
      if (accepted) request.getDataset().setTransferSyntaxUid(accepted.getAcceptedTransferSyntaxUid());
      const commandUid = operation === 'set'
        ? request.getRequestedSopInstanceUid() || request.getAffectedSopInstanceUid()
        : request.getAffectedSopInstanceUid() || request.getRequestedSopInstanceUid();
      const data = extractMppsDataset(request);
      if (operation === 'set' && !data.sopInstanceUid) data.sopInstanceUid = commandUid;
      if (!commandUid || commandUid !== data.sopInstanceUid) throw this.error('命令与 Dataset 的 SOP Instance UID 不一致', constants.Status.InvalidArgumentValue);
      if (operation === 'create') await this.workflow.createMpps(data);
      else await this.workflow.setMpps(data);
    } catch (error) {
      status = error.status || constants.Status.ProcessingFailure;
      comment = error.message || 'MPPS 处理失败';
      if (!(error instanceof RangeError) && !error.status && error.name !== 'MppsValidationError') {
        console.error('MPPS 请求处理错误:', error);
      }
    }
    const response = ResponseClass.fromRequest(request);
    response.setStatus(status);
    response.setErrorComment(comment);
    callback(response);
  }

  error(message, status) {
    const error = new Error(message);
    error.status = status;
    return error;
  }
}

export class MppsServer {
  constructor(options = {}) {
    this.options = {
      host: options.host ?? workflowConfig.mpps.host,
      port: options.port ?? workflowConfig.mpps.port,
      aeTitle: options.aeTitle ?? workflowConfig.mpps.aeTitle,
      pduTimeoutMs: options.pduTimeoutMs ?? workflowConfig.mpps.pduTimeoutMs,
      workflow: options.workflow || new PacsWorkflowService(),
    };
    this.server = null;
    this.scps = new Set();
    this._listeningPromise = null;
  }

  async start() {
    if (this.server) return this;
    if (this._listeningPromise) return this._listeningPromise;
    const scps = this.scps;
    const workflow = this.options.workflow;
    const aeTitle = this.options.aeTitle;
    const host = this.options.host;
    const port = this.options.port;
    const factory = class extends WorkflowScp {
      constructor(socket, opts) {
        super(socket, {
          ...opts,
          customOptions: { ...opts?.customOptions, workflow, aeTitle },
        });
        scps.add(this);
        this.on('close', () => scps.delete(this));
      }
    };
    this._listeningPromise = new Promise((resolve, reject) => {
      this.server = net.createServer((socket) => {
        const scp = new factory(socket, {
          connectTimeout: this.options.pduTimeoutMs,
          associationTimeout: this.options.pduTimeoutMs,
          pduTimeout: this.options.pduTimeoutMs,
        });
        scp.connected = true;
        scp.on('networkError', (error) => {
          scp.close();
          console.error('MPPS 网络错误:', error);
        });
      });
      this.server.on('error', (error) => console.error('MPPS 监听错误:', error));
      this.server.once('error', reject);
      this.server.listen(port, host, () => {
        this.options.port = this.server.address().port;
        resolve(this);
      });
    });
    return this._listeningPromise;
  }

  get port() {
    return this.server?.address()?.port ?? this.options.port;
  }

  async close() {
    if (!this.server) return;
    for (const scp of this.scps) scp.close();
    this.scps.clear();
    const server = this.server;
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    this.server = null;
    this._listeningPromise = null;
  }
}

export default MppsServer;
