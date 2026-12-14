// Un registro por hecho (migración 0249): la regla única que decide si dos
// registros de fuentes distintas son el mismo, y la cola de los que quedan en duda.
import './tools';

export { accountingDuplicatesList, accountingDuplicatesResolve } from './tools';
export {
  type Decisions,
  type FactReason,
  type FactVerdict,
  type InvoiceFact,
  type PartyRef,
  type RecordRef,
  compareDocNumbers,
  compareInvoices,
  compareParties,
  decideInvoices,
  pairKey,
} from './identity';
export {
  type Candidate as DuplicateCandidate,
  type ReviewSide,
  type SourceRecord,
  findInvoiceCandidates,
} from './candidates';
export {
  type DuplicateReview,
  type ReviewStatus,
  type ScanResult,
  countOpenReviews,
  listReviews,
  loadDecisions,
  resolveReview,
  scanInvoiceDuplicates,
} from './reviews';
