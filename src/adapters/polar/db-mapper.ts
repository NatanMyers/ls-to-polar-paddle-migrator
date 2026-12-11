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

export interface PolarDbMigrationArtifacts {
  plan: MigrationPlan;
  sql: string;
  prismaScript: string;
}

export function generatePolarDbMigration(params: {
  lsRecords: LemonSqueezyExportRecord[];
  targetMappings: TargetIdMappingRecord[];
  variantToPolarPriceMap: Record<string, string>;
  sqlOptions?: SqlGenerationOptions;
}): PolarDbMigrationArtifacts {
  const plan = buildMigrationPlan({
    provider: 'polar',
    lsRecords: params.lsRecords,
    targetMappings: params.targetMappings,
    variantToTargetPriceMap: params.variantToPolarPriceMap,
  });

  return {
    plan,
    sql: generateSqlMigration(plan, params.sqlOptions),
    prismaScript: generatePrismaMigrationScript(plan),
  };
}

export { parseLemonSqueezyCsv, parseLemonSqueezyJson };
