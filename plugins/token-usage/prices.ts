interface Price {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
}

export interface PriceTier extends Price {
  model: string;
  minPrompt: number;
  maxPrompt: number;
}

const ANY_PROMPT = Number.MAX_SAFE_INTEGER;
const HAIKU_5_5_LONG_PROMPT = 100_000;
const OPENAI_LONG_PROMPT = 272_000;

function claudePrice(input: number, output: number, cacheRead: number): Price {
  return {
    input,
    output,
    cacheRead,
    cacheWrite5m: input * 1.25,
    cacheWrite1h: input * 2,
  };
}

function claude(
  models: readonly string[],
  input: number,
  output: number,
  cacheRead: number,
): PriceTier[] {
  return models.map((model) => ({
    model,
    minPrompt: 0,
    maxPrompt: ANY_PROMPT,
    ...claudePrice(input, output, cacheRead),
  }));
}

function openai(
  models: readonly string[],
  input: number,
  output: number,
  cacheRead: number,
  cacheWrite: number,
): PriceTier[] {
  return models.flatMap((model) => [
    {
      model,
      minPrompt: 0,
      maxPrompt: OPENAI_LONG_PROMPT,
      input,
      output,
      cacheRead,
      cacheWrite5m: cacheWrite,
      cacheWrite1h: cacheWrite,
    },
    {
      model,
      minPrompt: OPENAI_LONG_PROMPT + 1,
      maxPrompt: ANY_PROMPT,
      input: input * 2,
      output: output * 1.5,
      cacheRead: cacheRead * 2,
      cacheWrite5m: cacheWrite * 2,
      cacheWrite1h: cacheWrite * 2,
    },
  ]);
}

function gemini(
  models: readonly string[],
  input: number,
  output: number,
  cacheRead: number,
): PriceTier[] {
  return models.map((model) => ({
    model,
    minPrompt: 0,
    maxPrompt: ANY_PROMPT,
    input,
    output,
    cacheRead,
    cacheWrite5m: input,
    cacheWrite1h: input,
  }));
}

export const PRICE_TIERS: readonly PriceTier[] = [
  ...claude(["claude-opus-5-5", "claude-opus-5-6"], 4, 20, 0.2),
  ...claude(
    ["claude-opus-4-6", "claude-opus-4-7", "claude-opus-4-8", "claude-opus-5"],
    5,
    25,
    0.5,
  ),
  ...claude(["claude-fable-5-2"], 8, 40, 0.2),
  ...claude(["claude-fable-5-1"], 10, 50, 0.25),
  ...claude(["claude-fable-5"], 10, 50, 1),
  ...claude(["claude-sonnet-5-5", "claude-sonnet-5-6"], 2, 10, 0.1),
  ...claude(["claude-sonnet-5"], 2, 10, 0.2),
  ...claude(["claude-haiku-4-5"], 1, 5, 0.1),
  {
    model: "claude-haiku-5-5",
    minPrompt: 0,
    maxPrompt: HAIKU_5_5_LONG_PROMPT,
    ...claudePrice(0.1, 0.5, 0.01),
  },
  {
    model: "claude-haiku-5-5",
    minPrompt: HAIKU_5_5_LONG_PROMPT + 1,
    maxPrompt: ANY_PROMPT,
    ...claudePrice(0.5, 2.5, 0.05),
  },
  ...openai(["gpt-6.1-terra"], 1, 5, 0.05, 1.25),
  ...openai(["gpt-6.1-sol", "gpt-6.2-sol"], 2, 10, 0.1, 2.5),
  ...openai(["gpt-6-sol"], 2, 10, 0.2, 2.5),
  ...openai(["gpt-6.2-astra", "gpt-6.3-astra"], 8, 40, 0.4, 10),
  ...openai(["gpt-6-astra"], 10, 50, 1, 12.5),
  ...openai(["gpt-6-luna"], 0.1, 0.5, 0.01, 0.125),
  ...gemini(["gemini-4-carbon"], 4, 20, 0.2),
  ...gemini(["gemini-4-neon"], 3, 15, 0.15),
  ...gemini(["gemini-helium", "gemini-4-hydrogen"], 1.5, 7.5, 0.075),
];
