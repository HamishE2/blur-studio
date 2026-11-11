import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-[3px] text-[13px] font-medium whitespace-nowrap transition-colors outline-none select-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-foreground text-background hover:bg-foreground/85",
        outline: "border border-input bg-panel hover:bg-accent",
        ghost: "text-foreground/80 hover:bg-accent hover:text-foreground aria-pressed:bg-accent aria-pressed:text-foreground",
        tool: "text-foreground/75 hover:bg-accent hover:text-foreground aria-pressed:bg-primary aria-pressed:text-primary-foreground",
      },
      size: {
        default: "h-7 px-2.5",
        sm: "h-6 px-2 text-xs",
        icon: "size-7",
        "icon-sm": "size-6 [&_svg:not([class*='size-'])]:size-3.5",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  }
)

function Button({ className, variant, size, tip, tipSide, ...props }: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & { tip?: string; tipSide?: "bottom" | "right" | "top" | "left" | "bottom-end" }) {
  return <button type="button" data-tip={tip} data-tip-side={tip ? tipSide : undefined}
    className={cn(buttonVariants({ variant, size, className }))} {...props} />
}

export { Button, buttonVariants }
