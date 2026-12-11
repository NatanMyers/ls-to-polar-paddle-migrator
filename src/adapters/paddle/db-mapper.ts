import {
  buildMigrationPlan,
  generatePrismaMigrationScript,
  generateSqlMigration,
  parseLemonSqueezyCsv,
  parseLemonSqueezyJson,
  type LemonSqueezyExportRecord,
  type MigrationPlan,
  type SqlGenerationOptions,
  type TargetIdMappingRecord,
} from '../shared/db-mapper.js';

export interface PaddleDbMigrationArtifacts {
  plan: MigrationPlan;
  sql: string;
  prismaScript: string;
}

export function generatePaddleDbMigration(params: {
  lsRecords: LemonSqueezyExportRecord[];
  targetMappings: TargetIdMappingRecord[];
  variantToPaddlePriceMap: Record<string, string>;
  sqlOptions?: SqlGenerationOptions;
}): PaddleDbMigrationArtifacts {
  const plan = buildMigrationPlan({
    provider: 'paddle',
    lsRecords: params.lsRecords,
    targetMappings: params.targetMappings,
    variantToTargetPriceMap: params.variantToPaddlePriceMap,
  });

  return {
    plan,
    sql: generateSqlMigration(plan, params.sqlOptions),
    prismaScript: generatePrismaMigrationScript(plan),
  };
}

export { parseLemonSqueezyCsv, parseLemonSqueezyJson };
