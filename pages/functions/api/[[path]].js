import {sendQqFeedback} from '../../src/qq-feedback-mail.js';
import worker from '../../src/worker.js';
import { renderClassReport } from '../../src/class-report.js';

export function onRequest({request,env}) {
  return worker.fetch(request,{...env,SEND_DEVELOPER_FEEDBACK:env.SEND_DEVELOPER_FEEDBACK??sendQqFeedback,CLASS_REPORT:env.CLASS_REPORT??renderClassReport});
}
