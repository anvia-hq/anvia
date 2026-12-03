import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-lg border border-transparent bg-clip-padding text-base font-medium outline-none transition-all select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring active:translate-y-px disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-foreground text-background hover:bg-foreground/90",
        primary: "bg-primary text-primary-foreground hover:bg-[var(--sb-action-hover)]",
        ghost: "text-muted-foreground hover:bg-transparent hover:text-foreground",
        outline:
          "border-border bg-transparent text-foreground hover:border-foreground/40 hover:bg-accent",
        destructive:
          "bg-status-danger-fill text-status-danger-ink hover:border-status-danger-ink hover:bg-status-danger-fill",
        secondary:
          "border-border bg-secondary text-secondary-foreground hover:border-foreground hover:bg-transparent",
      },
      size: {
        default: "h-8 gap-1.5 px-2.5",
        icon: "size-8 p-0",
        sm: "h-7 gap-1 px-2.5 text-sm",
      },
      /** `mono` is the console action style: uppercase Geist Mono labels for page-level actions. */
      look: {
        default: "",
        mono: "font-mono text-xs font-medium uppercase tracking-[0.08em] [&_svg]:size-3.5",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
      look: "default",
    },
  },
);

export type ButtonProps = React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  };

export function Button({ className, variant, size, look, asChild = false, ...props }: ButtonProps) {
  const Comp = asChild ? Slot : "button";
  return <Comp className={cn(buttonVariants({ variant, size, look, className }))} {...props} />;
}

export { buttonVariants };
