import type { ColorCondition, ColorSettingsEdit } from '@/application/services/js-services/http/conditional-color-api';

import type { ColorRules } from './useColorRules';

export const ADD_CONDITION = 'add_condition';
export const ADD_GROUP = 'add_group';

// These bounds include the root, just like the shared filter decoder.
export const MAX_FILTER_DEPTH = 32;
export const MAX_FILTER_NODES = 256;

export function countNodes(node: ColorCondition): number {
  return node.type === 'predicate' ? 1 : node.children.reduce((n, child) => n + countNodes(child), 1);
}

export function partRowId(part: string, nodeId?: string) {
  return nodeId ? `part:${nodeId}:${part}` : `part:${part}`;
}

export function findCondition(node: ColorCondition | undefined, id: string): ColorCondition | undefined {
  if (!node || node.node_id === id) return node;
  if (node.type === 'group') {
    for (const child of node.children) {
      const found = findCondition(child, id);

      if (found) return found;
    }
  }
}

export function targetFields(node: ColorCondition): string[] {
  if (node.type === 'predicate') return node.rule.field_id ? [node.rule.field_id] : [];

  return [...new Set(node.children.flatMap(targetFields))];
}

export function editPredicate(edit: ColorRules['edit'], nodeId?: string): ColorRules['edit'] {
  if (!nodeId) return edit;

  return (next: ColorSettingsEdit) => {
    switch (next.type) {
      case 'set_field':
      case 'choose':
      case 'set_value':
      case 'toggle':
        return edit({ ...next, node_id: nodeId });
      default:
        return edit(next);
    }
  };
}
