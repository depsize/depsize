export { analyze, buildReport, why } from './analyze.js';
export { ALTERNATIVES } from './alternatives.js';
export { compare, parseReport } from './compare.js';
export { estimateAdd, type Estimate, type EstimatedPackage, type EstimateOptions } from './estimate.js';
export {
  formatComparison,
  formatComparisonMarkdown,
  formatEstimate,
  formatReport,
  formatReportMarkdown,
  formatWhy,
  type Check,
  type FormatOptions,
} from './format.js';
export { buildGraph, DepsizeError, type Graph, type PackageNode } from './scan.js';
export { formatSize, parseSize } from './size.js';
export type * from './types.js';
