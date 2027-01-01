export type TruncationResult = {
  text: string;
  truncated: boolean;
  originalLength: number;
};

export function truncateText(
  text: string,
  maxChars: number,
  suffix = "\n...[truncated]",
): TruncationResult {
  if (!Number.isSafeInteger(maxChars) || maxChars <= 0) {
    throw new RangeError("maxChars must be a positive safe integer.");
  }

  if (text.length <= maxChars) {
    return { text, truncated: false, originalLength: text.length };
  }

  if (maxChars <= suffix.length) {
    return {
      text: text.slice(0, maxChars),
      truncated: true,
      originalLength: text.length,
    };
  }

  const headLength = maxChars - suffix.length;
  return {
    text: `${text.slice(0, headLength)}${suffix}`,
    truncated: true,
    originalLength: text.length,
  };
}

export const TRUNCATED_MIDDLE = "\n...[truncated]...\n";

/** Keeps the start and the end of `text`, for output whose last lines matter most. */
export function truncateMiddle(text: string, maxChars: number): TruncationResult {
  const keep = maxChars - TRUNCATED_MIDDLE.length;

  if (text.length <= maxChars || keep < 2) return truncateText(text, maxChars);

  const tailLength = Math.ceil(keep / 2);
  return {
    text: `${text.slice(0, keep - tailLength)}${TRUNCATED_MIDDLE}${text.slice(-tailLength)}`,
    truncated: true,
    originalLength: text.length,
  };
}
