import {
  getProviderDefinition as getBuiltIn,
  listProviderDefinitions as listBuiltIns,
} from '@/lib/providers/registry';
import type { CustomProviderRecord, ProviderDefinition } from '@/lib/providers/types';
import { customProviderRepo } from '@/lib/server/db';

function customDefinition(record: CustomProviderRecord): ProviderDefinition {
  return {
    id: record.id,
    name: record.name,
    kind: 'openai-compatible',
    baseUrl: record.baseUrl,
    builtIn: false,
    logo: '/providers/custom.svg',
    videoContract: 'apx',
    configVersion: record.configVersion,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function customDefinitionOrUndefined(
  record: CustomProviderRecord | undefined,
): ProviderDefinition | undefined {
  return record ? customDefinition(record) : undefined;
}

export function getProviderDefinition(id: string): ProviderDefinition | undefined {
  return getBuiltIn(id) ?? customDefinitionOrUndefined(customProviderRepo.get(id));
}

export function listProviderDefinitions(): ProviderDefinition[] {
  return [...listBuiltIns(), ...customProviderRepo.list().map(customDefinition)];
}
