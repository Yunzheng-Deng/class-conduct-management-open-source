import worker from '../../src/worker.js';
import { renderClassReport } from '../../src/class-report.js';

export function onRequest({request,env}) {
  return worker.fetch(request,{...env,CLASS_REPORT:renderClassReport});
}
