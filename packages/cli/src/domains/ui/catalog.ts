export const registryItemNames = [
  "chat",
  "thread",
  "message",
  "composer",
  "attachment",
  "markdown",
  "tool-fallback",
] as const;

export type RegistryItemName = (typeof registryItemNames)[number];

export type RegistryCss = {
  [rule: string]: RegistryCss | string;
};

export type RegistryCatalogEntry = {
  name: RegistryItemName;
  title: string;
  description: string;
  files: readonly string[];
  hasRevealCss: boolean;
};

export const registryCatalog: Record<RegistryItemName, RegistryCatalogEntry> = {
  chat: {
    name: "chat",
    title: "Anvia chat",
    description: "A complete editable Anvia chat interface.",
    files: [
      "attachment.tsx",
      "markdown.tsx",
      "tool-fallback.tsx",
      "message.tsx",
      "composer.tsx",
      "thread.tsx",
      "chat.tsx",
    ],
    hasRevealCss: true,
  },
  thread: {
    name: "thread",
    title: "Anvia thread",
    description: "Editable Anvia thread UI.",
    files: ["attachment.tsx", "markdown.tsx", "tool-fallback.tsx", "message.tsx", "thread.tsx"],
    hasRevealCss: true,
  },
  message: {
    name: "message",
    title: "Anvia message",
    description: "Editable Anvia message UI.",
    files: ["attachment.tsx", "markdown.tsx", "tool-fallback.tsx", "message.tsx"],
    hasRevealCss: true,
  },
  composer: {
    name: "composer",
    title: "Anvia composer",
    description: "Editable Anvia composer UI.",
    files: ["attachment.tsx", "composer.tsx"],
    hasRevealCss: false,
  },
  attachment: {
    name: "attachment",
    title: "Anvia attachment",
    description: "Editable Anvia attachment UI.",
    files: ["attachment.tsx"],
    hasRevealCss: false,
  },
  markdown: {
    name: "markdown",
    title: "Anvia markdown",
    description: "Editable Anvia markdown UI.",
    files: ["markdown.tsx"],
    hasRevealCss: true,
  },
  "tool-fallback": {
    name: "tool-fallback",
    title: "Anvia tool-fallback",
    description: "Editable Anvia tool-fallback UI.",
    files: ["tool-fallback.tsx"],
    hasRevealCss: false,
  },
};

export const revealCss: RegistryCss = {
  "@keyframes anvia-stream-gradient-settle": {
    to: {
      opacity: "1",
    },
  },
  "@layer components": {
    '.anvia-markdown [data-state="revealing"]': {
      animation:
        "anvia-stream-gradient-settle var(--anvia-stream-reveal-duration, 180ms) linear both",
      opacity: "var(--anvia-stream-reveal-opacity, 1)",
    },
    "@media (prefers-reduced-motion: reduce)": {
      '.anvia-markdown [data-state="revealing"]': {
        animation: "none",
        opacity: "1",
      },
    },
  },
};

export function isRegistryItemName(value: string): value is RegistryItemName {
  return (registryItemNames as readonly string[]).includes(value);
}

export function closestRegistryItemName(value: string): RegistryItemName | undefined {
  let best: RegistryItemName | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const name of registryItemNames) {
    const distance = levenshteinDistance(value, name);

    if (distance < bestDistance) {
      bestDistance = distance;
      best = name;
    }
  }

  return bestDistance <= 2 ? best : undefined;
}

function levenshteinDistance(left: string, right: string): number {
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);

  for (let i = 1; i <= left.length; i += 1) {
    let diagonal = previous[0]!;
    previous[0] = i;

    for (let j = 1; j <= right.length; j += 1) {
      const above = previous[j]!;
      previous[j] = Math.min(
        above + 1,
        previous[j - 1]! + 1,
        diagonal + (left[i - 1] === right[j - 1] ? 0 : 1),
      );
      diagonal = above;
    }
  }

  return previous[right.length]!;
}
