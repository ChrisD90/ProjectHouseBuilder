import type { Row } from './core';
import { roundScenarioMoney } from './scenario-tax';

// Snapshot capacity minus all other planned allocations, never live account writes.
export function scenarioFundingAccounts(draft: Row, accounts: Row[], target: string): Row[] {
  const used: Record<string, number> = {};
  const add = (allocations: Row) => {
    for (const [key, value] of Object.entries(allocations))
      used[key] = (used[key] || 0) + Number(value || 0);
  };
  let income = 0;
  for (const line of draft.lines) {
    if (!line.enabled) continue;
    if (line.kind === 'income') income += Number(line.amount || 0);
    else if (line.id !== target) add(line.allocations);
  }
  if (target !== 'reserve') add(draft.reserve.allocations);
  const active =
    target === 'reserve' ? draft.reserve : draft.lines.find((line: Row) => line.id === target);
  const sources = [...accounts];
  if (income > 0 || used.income || Number(active?.allocations?.income || 0))
    sources.push({
      key: 'income',
      kind: 'income',
      name: 'Geplante Einnahmen',
      available: roundScenarioMoney(income),
      reserve: 0,
    });
  return sources.map((account) => ({
    ...account,
    other_allocated: roundScenarioMoney(used[account.key] || 0),
    available_for_position: roundScenarioMoney(
      Number(account.available) - (used[account.key] || 0),
    ),
  }));
}
