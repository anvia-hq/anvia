import * as clack from "@clack/prompts";

import type { PromptAdapter, PromptOption } from "./types";

export class CliCancelError extends Error {
  constructor(message = "Operation cancelled.") {
    super(message);
    this.name = "CliCancelError";
  }
}

function unwrapPrompt<Value>(value: Value): Exclude<Value, symbol> {
  if (clack.isCancel(value)) {
    clack.cancel("Cancelled.");
    throw new CliCancelError();
  }

  return value as Exclude<Value, symbol>;
}

function toClackOptions<Value extends string>(
  options: PromptOption<Value>[],
): clack.Option<Value>[] {
  return options.map((option) => {
    const entry = {
      value: option.value,
      label: option.label,
    } as clack.Option<Value>;

    if (option.hint !== undefined) {
      entry.hint = option.hint;
    }

    return entry;
  });
}

export function createClackPrompts(): PromptAdapter {
  return {
    intro(title) {
      clack.intro(title);
    },
    outro(message) {
      clack.outro(message);
    },
    cancel(message) {
      clack.cancel(message);
    },
    note(message, title) {
      clack.note(message, title);
    },
    info(message) {
      clack.log.info(message);
    },
    success(message) {
      clack.log.success(message);
    },
    warn(message) {
      clack.log.warn(message);
    },
    error(message) {
      clack.log.error(message);
    },
    async select<Value extends string>(options: {
      message: string;
      options: PromptOption<Value>[];
      initialValue?: Value;
    }): Promise<Value> {
      const promptOptions: Parameters<typeof clack.select<Value>>[0] = {
        message: options.message,
        options: toClackOptions(options.options),
      };

      if (options.initialValue !== undefined) {
        promptOptions.initialValue = options.initialValue;
      }

      return unwrapPrompt(await clack.select<Value>(promptOptions));
    },
    async multiselect<Value extends string>(options: {
      message: string;
      options: PromptOption<Value>[];
      initialValues?: Value[];
      required?: boolean;
    }): Promise<Value[]> {
      const promptOptions: Parameters<typeof clack.multiselect<Value>>[0] = {
        message: options.message,
        options: toClackOptions(options.options),
      };

      if (options.initialValues !== undefined) {
        promptOptions.initialValues = options.initialValues;
      }

      if (options.required !== undefined) {
        promptOptions.required = options.required;
      }

      return unwrapPrompt(await clack.multiselect<Value>(promptOptions));
    },
    async confirm(options) {
      const promptOptions: Parameters<typeof clack.confirm>[0] = {
        message: options.message,
      };

      if (options.initialValue !== undefined) {
        promptOptions.initialValue = options.initialValue;
      }

      return unwrapPrompt(await clack.confirm(promptOptions));
    },
    async text(options) {
      const promptOptions: Parameters<typeof clack.text>[0] = {
        message: options.message,
      };

      if (options.placeholder !== undefined) {
        promptOptions.placeholder = options.placeholder;
      }

      if (options.defaultValue !== undefined) {
        promptOptions.defaultValue = options.defaultValue;
      }

      if (options.initialValue !== undefined) {
        promptOptions.initialValue = options.initialValue;
      }

      if (options.validate !== undefined) {
        const validate = options.validate;
        promptOptions.validate = (value) => validate(value ?? "");
      }

      return unwrapPrompt(await clack.text(promptOptions));
    },
  };
}

/**
 * Plain stream-backed prompt adapter for non-interactive runs so all output
 * respects injected stdout/stderr sinks instead of writing directly to TTY.
 */
export function createPlainPrompts(
  writeStdout: (line: string) => void,
  writeStderr: (line: string) => void,
): PromptAdapter {
  const unsupported = (): never => {
    throw new Error("Interactive prompt requested in non-interactive mode.");
  };

  return {
    intro(title) {
      writeStdout(title);
    },
    outro(message) {
      writeStdout(message);
    },
    cancel(message) {
      writeStderr(message);
    },
    note(message, title) {
      if (title !== undefined) {
        writeStdout(`${title}: ${message}`);
      } else {
        writeStdout(message);
      }
    },
    info(message) {
      writeStdout(message);
    },
    success(message) {
      writeStdout(message);
    },
    warn(message) {
      writeStderr(message);
    },
    error(message) {
      writeStderr(message);
    },
    select: unsupported,
    multiselect: unsupported,
    confirm: unsupported,
    text: unsupported,
  };
}
