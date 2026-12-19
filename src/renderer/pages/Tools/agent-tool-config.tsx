import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { IconChevronRight } from '@tabler/icons-react';
import { Switch } from '@/renderer/components/ui/switch';
import {
  ToggleGroup,
  ToggleGroupItem,
} from '@/renderer/components/ui/toggle-group';
import { useSkillDisplayName } from '@/renderer/components/skills-ui/skill-metadata';
import { cn } from '@/renderer/lib/utils';
import { AgentToolMode } from '@/types/agent';
import { Tool, ToolType } from '@/types/tool';
import { toolDetailPath } from './hub-model';
import { DetailSection } from './detail-layout';

/** Loaded automatically when the agent has skills or sub-agents to offer. */
const MANAGED_TOOL_IDS = new Set([
  `${ToolType.BUILD_IN}:Skill`,
  `${ToolType.BUILD_IN}:Agent`,
]);

type ToolOption = {
  id: string;
  label: string;
  description?: string;
  members: { id: string; label: string }[];
};

type ToolGroup = {
  type: ToolType;
  labelKey: string;
  options: ToolOption[];
};

type OptionState = 'on' | 'off' | 'partial';

function optionState(selection: Set<string>, option: ToolOption): OptionState {
  if (selection.has(option.id)) return 'on';
  const enabled = option.members.filter((member) =>
    selection.has(member.id),
  ).length;
  if (enabled === 0) return 'off';
  return enabled === option.members.length ? 'on' : 'partial';
}

function memberEnabled(
  selection: Set<string>,
  option: ToolOption,
  memberId: string,
) {
  return selection.has(option.id) || selection.has(memberId);
}

function withoutOption(selection: string[], option: ToolOption) {
  const ids = new Set([option.id, ...option.members.map((x) => x.id)]);
  return selection.filter((id) => !ids.has(id));
}

function setOption(selection: string[], option: ToolOption, on: boolean) {
  const rest = withoutOption(selection, option);
  return on ? [...rest, option.id] : rest;
}

function setMember(
  selection: string[],
  option: ToolOption,
  memberId: string,
  on: boolean,
) {
  const current = new Set(selection);
  const enabled = option.members
    .filter((member) =>
      member.id === memberId ? on : memberEnabled(current, option, member.id),
    )
    .map((member) => member.id);
  const rest = withoutOption(selection, option);
  if (enabled.length === option.members.length) return [...rest, option.id];
  return [...rest, ...enabled];
}

function useToolGroups(catalog: Record<ToolType, Tool[]>): ToolGroup[] {
  const { t } = useTranslation();
  const skillName = useSkillDisplayName();
  return useMemo(() => {
    const builtInLabel = (name: string) =>
      t(`tool_name.${name.toLowerCase()}`, name);
    return [
      {
        type: ToolType.BUILD_IN,
        labelKey: 'tools_hub.tabs.builtin',
        options: (catalog[ToolType.BUILD_IN] ?? [])
          .filter((tool) => !MANAGED_TOOL_IDS.has(tool.id))
          .map((tool) => ({
            id: tool.id,
            label: builtInLabel(tool.name),
            description: tool.description,
            members: (tool.tools ?? []).map((member) => ({
              id: member.id,
              label: builtInLabel(member.name),
            })),
          })),
      },
      {
        type: ToolType.MCP,
        labelKey: 'tools_hub.tabs.connectors',
        options: (catalog[ToolType.MCP] ?? []).map((server) => ({
          id: server.id,
          label: server.name,
          description: server.description,
          members: (server.tools ?? []).map((member) => ({
            id: member.id,
            label: member.name,
          })),
        })),
      },
      {
        type: ToolType.SKILL,
        labelKey: 'tools_hub.tabs.skills',
        options: (catalog[ToolType.SKILL] ?? []).map((skill) => ({
          id: skill.id,
          label: skillName(skill),
          description: skill.description,
          members: [],
        })),
      },
    ];
  }, [catalog, skillName, t]);
}

function ToolOptionRow({
  option,
  selection,
  readOnly,
  onChange,
}: {
  option: ToolOption;
  selection: Set<string>;
  readOnly: boolean;
  onChange: (update: (selection: string[]) => string[]) => void;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const state = optionState(selection, option);
  const expandable = option.members.length > 0;
  const enabledMembers = option.members.filter((member) =>
    memberEnabled(selection, option, member.id),
  ).length;

  return (
    <li className="flex flex-col">
      <div className="flex min-h-12 items-center gap-2 px-3 py-2">
        {expandable ? (
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={t(
              expanded
                ? 'tools_hub.agent.collapse_tools'
                : 'tools_hub.agent.expand_tools',
              { name: option.label },
            )}
            onClick={() => setExpanded((value) => !value)}
            className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <IconChevronRight
              className={cn(
                'size-4 transition-transform motion-reduce:transition-none',
                expanded && 'rotate-90',
              )}
            />
          </button>
        ) : (
          <span aria-hidden="true" className="size-6 shrink-0" />
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <Link
            to={toolDetailPath(option.id)}
            className="truncate text-sm outline-none hover:underline focus-visible:underline"
          >
            {option.label}
          </Link>
          {option.description ? (
            <span
              className="truncate text-xs text-muted-foreground"
              title={option.description}
            >
              {option.description}
            </span>
          ) : null}
        </div>
        {expandable && state === 'partial' ? (
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
            {t('tools_hub.agent.tools_partial', {
              count: enabledMembers,
              total: option.members.length,
            })}
          </span>
        ) : null}
        <Switch
          aria-label={option.label}
          checked={state !== 'off'}
          disabled={readOnly}
          onCheckedChange={(checked) =>
            onChange((current) => setOption(current, option, checked))
          }
        />
      </div>
      {expandable && expanded ? (
        <ul className="flex flex-col border-t bg-muted/30 py-1 pr-3 pl-11">
          {option.members.map((member) => (
            <li
              key={member.id}
              className="flex min-h-9 items-center justify-between gap-2"
            >
              <span className="truncate font-mono text-xs">{member.label}</span>
              <Switch
                aria-label={member.label}
                checked={memberEnabled(selection, option, member.id)}
                disabled={readOnly}
                onCheckedChange={(checked) =>
                  onChange((current) =>
                    setMember(current, option, member.id, checked),
                  )
                }
              />
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function AgentToolConfig({
  mode,
  tools,
  defaultTools,
  catalog,
  onModeChange,
  onToolsChange,
}: {
  mode: AgentToolMode;
  /** Custom-mode selection. */
  tools: string[];
  /** What inherit mode loads right now. */
  defaultTools: string[];
  /** Globally enabled tools, MCP servers and skills. */
  catalog: Record<ToolType, Tool[]>;
  onModeChange: (mode: AgentToolMode) => void;
  onToolsChange: (tools: string[]) => void;
}) {
  const { t } = useTranslation();
  const groups = useToolGroups(catalog);
  const inherit = mode === AgentToolMode.INHERIT;
  const selectionList = inherit ? defaultTools : tools;
  const selection = useMemo(() => new Set(selectionList), [selectionList]);
  const enabledCount = groups.reduce(
    (count, group) =>
      count +
      group.options.filter((option) => optionState(selection, option) !== 'off')
        .length,
    0,
  );

  return (
    <DetailSection
      title={t('tools_hub.agent.tools')}
      count={enabledCount}
      description={
        inherit
          ? t('tools_hub.agent.tool_mode_inherit_hint')
          : t('tools_hub.agent.tool_mode_custom_hint')
      }
      actions={
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          aria-label={t('tools_hub.agent.tool_mode')}
          value={mode}
          onValueChange={(value) => {
            if (value) onModeChange(value as AgentToolMode);
          }}
        >
          <ToggleGroupItem value={AgentToolMode.INHERIT} className="px-3">
            {t('tools_hub.agent.tool_mode_inherit')}
          </ToggleGroupItem>
          <ToggleGroupItem value={AgentToolMode.CUSTOM} className="px-3">
            {t('tools_hub.agent.tool_mode_custom')}
          </ToggleGroupItem>
        </ToggleGroup>
      }
    >
      <div className="flex flex-col gap-4">
        {groups.map((group) => {
          const enabled = group.options.filter(
            (option) => optionState(selection, option) !== 'off',
          ).length;
          return (
            <div key={group.type} className="flex flex-col gap-2">
              <h3 className="text-xs font-medium text-muted-foreground">
                {t(group.labelKey)}
                <span className="ml-1.5 tabular-nums">
                  {enabled}/{group.options.length}
                </span>
              </h3>
              {group.options.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t('tools_hub.agent.tools_none_enabled')}
                </p>
              ) : (
                <ul className="flex flex-col divide-y rounded-lg border bg-background dark:bg-input/30">
                  {group.options.map((option) => (
                    <ToolOptionRow
                      key={option.id}
                      option={option}
                      selection={selection}
                      readOnly={inherit}
                      onChange={(update) => onToolsChange(update(tools))}
                    />
                  ))}
                </ul>
              )}
            </div>
          );
        })}
        <p className="text-xs text-muted-foreground">
          {t('tools_hub.agent.tools_managed_hint')}
        </p>
      </div>
    </DetailSection>
  );
}
