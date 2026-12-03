import { useMemo } from 'react';
import { translate, useT, type DrpLocale, type MessageKey } from '../i18n/core';
import { visualsMessages } from '../i18n/messages/visuals';
import { getVisual, type VisualDefinition, type VisualGroup, type VisualRole, type VisualType, type WellRole } from './registry';

/**
 * Names for visual types, groups and field wells in the active language (ADR-033 phase 2).
 *
 * `registry.ts` keeps its English text, because that text also documents the structure; the
 * catalog mirrors it key by key and `visuals.test.ts` fails if the two ever drift. English
 * therefore reads exactly as the registry says, and Vietnamese comes from the catalog.
 */
type Key = MessageKey<typeof visualsMessages.en>;
const known = (key: string): key is Key => Object.prototype.hasOwnProperty.call(visualsMessages.en, key);

export interface VisualText {
  /** "KPI card" / "Thẻ KPI". */
  label: (type: VisualType) => string;
  description: (type: VisualType) => string;
  group: (group: VisualGroup) => string;
  /** Field-well name for this visual, such as "Values" / "Giá trị". */
  roleLabel: (type: VisualType, role: WellRole) => string;
  roleHint: (type: VisualType, role: WellRole) => string;
  /** The definition with its text already translated, for lists and pickers. */
  visual: (type: VisualType) => VisualDefinition;
}

function build(get: (key: Key) => string): VisualText {
  // An unknown key means the registry gained an entry the catalog has not mirrored yet.
  const text = (key: string, english: string) => known(key) ? get(key) : english;
  const label = (type: VisualType) => text(`visual.${type}.label`, getVisual(type).label);
  const description = (type: VisualType) => text(`visual.${type}.description`, getVisual(type).description);
  const roleOf = (type: VisualType, role: WellRole) => getVisual(type).roles.find(item => item.id === role);
  const roleLabel = (type: VisualType, role: WellRole) => text(`role.${type}.${role}.label`, roleOf(type, role)?.label ?? role);
  const roleHint = (type: VisualType, role: WellRole) => text(`role.${type}.${role}.hint`, roleOf(type, role)?.hint ?? '');
  return {
    label,
    description,
    group: group => text(`group.${group}`, group),
    roleLabel,
    roleHint,
    visual: type => {
      const definition = getVisual(type);
      const roles: VisualRole[] = definition.roles.map(role => ({ ...role, label: roleLabel(type, role.id), hint: roleHint(type, role.id) }));
      return { ...definition, label: label(type), description: description(type), roles };
    },
  };
}

/** Outside React (chart models, exports). */
export function visualTextFor(locale: DrpLocale): VisualText {
  return build(key => translate(visualsMessages, locale, key));
}

/** Inside React: follows the active locale and any host overrides. */
export function useVisualText(): VisualText {
  const t = useT(visualsMessages);
  return useMemo(() => build(key => t(key)), [t]);
}
