// Gross remains the scenario's canonical budget amount. Tax is planning metadata.
export const roundScenarioMoney = (value: number) =>
  Math.round((value + Number.EPSILON) * 100) / 100;
export function scenarioNet(gross: number | string, rate: number | null): number | '' {
  return gross === '' || rate === null ? '' : roundScenarioMoney(Number(gross) / (1 + rate / 100));
}
export function scenarioGross(net: number | string, rate: number): number | '' {
  return net === '' ? '' : roundScenarioMoney(Number(net) * (1 + rate / 100));
}
