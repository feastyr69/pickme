import { cloneElement, type ButtonHTMLAttributes, type ReactElement } from "react";
import { cn } from "@/lib/utils";

type RainbowButtonProps =
  | (ButtonHTMLAttributes<HTMLButtonElement> & { asChild?: false })
  | { asChild: true; className?: string; children: ReactElement<{ className?: string }> };

export function RainbowButton(props: RainbowButtonProps) {
  const className = cn(
    "rainbow-button group relative isolate inline-flex h-11 cursor-pointer items-center justify-center gap-2 rounded-full px-5 py-2 font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-current disabled:pointer-events-none disabled:opacity-50",
    props.className,
  );

  if (props.asChild) {
    return cloneElement(props.children, {
      className: cn(className, props.children.props.className),
    });
  }

  const { asChild, className: _className, type = "button", ...buttonProps } = props;
  return <button {...buttonProps} type={type} className={className} />;
}
