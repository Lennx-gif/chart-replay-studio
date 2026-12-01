import * as React from 'react';
import * as SelectPrimitive from '@radix-ui/react-select';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface StudioSelectOption {
  value: string;
  label: string;
  sublabel?: string;
  badge?: string;
  disabled?: boolean;
}

export interface StudioSelectProps {
  value: string;
  onValueChange: (value: string) => void;
  options: StudioSelectOption[];
  placeholder?: string;
  size?: 'xs' | 'sm' | 'md';
  className?: string;
  triggerClassName?: string;
  contentClassName?: string;
  ariaLabel?: string;
  title?: string;
  disabled?: boolean;
}

const SIZE_CLASSES: Record<'xs' | 'sm' | 'md', string> = {
  xs: 'h-6 px-2 text-[11px] rounded',
  sm: 'h-7 px-2.5 text-xs rounded-md',
  md: 'h-8 px-3 text-xs rounded-md',
};

export const StudioSelect = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Trigger>,
  StudioSelectProps
>(function StudioSelect(
  {
    value,
    onValueChange,
    options,
    placeholder = 'Select...',
    size = 'sm',
    className,
    triggerClassName,
    contentClassName,
    ariaLabel,
    title,
    disabled,
  },
  ref,
) {
  const selectedOption = options.find((opt) => opt.value === value);

  return (
    <SelectPrimitive.Root value={value} onValueChange={onValueChange} disabled={disabled}>
      <SelectPrimitive.Trigger
        ref={ref}
        aria-label={ariaLabel}
        title={title}
        className={cn(
          'group inline-flex items-center justify-between gap-2 w-full min-w-0 font-mono text-foreground',
          'bg-[#141413] hover:bg-[#1c1b18] border border-[#2a2926] hover:border-[#f59e0b]/45',
          'focus:outline-none focus:ring-1 focus:ring-[#f59e0b] focus:border-[#f59e0b]',
          'transition-colors duration-150 cursor-pointer select-none',
          'disabled:cursor-not-allowed disabled:opacity-50',
          SIZE_CLASSES[size],
          className,
          triggerClassName,
        )}
      >
        <span className="truncate text-left flex-1 min-w-0">
          <SelectPrimitive.Value placeholder={placeholder}>
            {selectedOption ? selectedOption.label : placeholder}
          </SelectPrimitive.Value>
        </span>
        <SelectPrimitive.Icon asChild>
          <ChevronDown
            size={size === 'xs' ? 11 : 13}
            className="shrink-0 text-[#f59e0b]/80 transition-transform duration-150 group-data-[state=open]:rotate-180"
          />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>

      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={4}
          collisionPadding={8}
          className={cn(
            'relative z-[100] max-h-64 min-w-[var(--radix-select-trigger-width)] max-w-[90vw] overflow-hidden',
            'rounded-lg border border-[#2a2926] bg-[#1c1b18] text-foreground shadow-2xl',
            'data-[state=open]:animate-in data-[state=closed]:animate-out',
            'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
            'data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95',
            'data-[side=bottom]:slide-in-from-top-1 data-[side=top]:slide-in-from-bottom-1',
            contentClassName,
          )}
        >
          <SelectPrimitive.ScrollUpButton className="flex cursor-default items-center justify-center py-1 text-muted-foreground bg-[#1c1b18]">
            <ChevronUp size={12} />
          </SelectPrimitive.ScrollUpButton>

          <SelectPrimitive.Viewport className="p-1 max-h-60 overflow-y-auto">
            {options.map((opt) => (
              <SelectPrimitive.Item
                key={opt.value}
                value={opt.value}
                disabled={opt.disabled}
                className={cn(
                  'relative flex w-full cursor-pointer select-none items-center justify-between gap-2 rounded-md py-1.5 pl-7 pr-2.5 text-xs font-mono outline-none',
                  'text-foreground/90 transition-colors duration-100',
                  'focus:bg-[#292620] focus:text-[#f59e0b]',
                  'data-[highlighted]:bg-[#292620] data-[highlighted]:text-[#f59e0b]',
                  'data-[state=checked]:bg-[#292620]/80 data-[state=checked]:text-[#f59e0b] data-[state=checked]:font-semibold',
                  'data-[disabled]:pointer-events-none data-[disabled]:opacity-40',
                )}
              >
                <span className="absolute left-2 flex h-3.5 w-3.5 items-center justify-center text-[#f59e0b]">
                  <SelectPrimitive.ItemIndicator>
                    <Check size={12} />
                  </SelectPrimitive.ItemIndicator>
                </span>

                <div className="min-w-0 flex-1 flex items-center justify-between gap-2">
                  <SelectPrimitive.ItemText>
                    <span className="truncate">{opt.label}</span>
                  </SelectPrimitive.ItemText>
                  {opt.badge && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#141413] border border-[#2a2926] text-muted-foreground shrink-0">
                      {opt.badge}
                    </span>
                  )}
                </div>

                {opt.sublabel && (
                  <span className="text-[10px] text-muted-foreground shrink-0">{opt.sublabel}</span>
                )}
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>

          <SelectPrimitive.ScrollDownButton className="flex cursor-default items-center justify-center py-1 text-muted-foreground bg-[#1c1b18]">
            <ChevronDown size={12} />
          </SelectPrimitive.ScrollDownButton>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
});
