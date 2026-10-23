/**
 * Browser build only: stands in for "@glaze/core/components" (see web/vite.config.mjs).
 *
 * Everything is the SDK's own export except the native-menu families — DropdownMenu,
 * ContextMenu and Select — and SplitView. In Glaze menu items are markers that render nothing
 * and become a native macOS menu; a browser has no such menu, so here the same JSX API renders
 * the SDK's DOM-drawn Custom* menus instead. SplitView gains a sidebar toggle and starts with
 * the sidebar collapsed on phone-sized screens. Call sites stay untouched.
 *
 * Native item `onSelect` fires after the menu has closed, so actions that open a dialog
 * do not fight the menu for focus; the adapters keep that order by deferring it a tick.
 */

import * as React from "react";
import {
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Calendar,
  ChevronDown,
  ChevronRight,
  Circle,
  CircleCheck,
  CirclePlus,
  CircleX,
  CornerDownRight,
  CornerUpLeft,
  Flag,
  Folder,
  Inbox,
  LayoutGrid,
  Pencil,
  Plus,
  SlidersHorizontal,
  SquareArrowOutUpRight,
  SquarePen,
  SquarePlus,
  Tag,
  Trash2,
  Undo2,
  type LucideIcon,
} from "lucide-react";

import * as Sdk from "@glaze/core/components";

import { NAVIGATED_EVENT } from "./router";

export * from "@glaze/core/components";

type NativeItemProps = React.ComponentProps<typeof Sdk.DropdownMenuItem>;
type NativeMenuIcon = NonNullable<NativeItemProps["icon"]>;
type NativeMenuColor = NativeItemProps["color"];

// ── Shared item rendering ────────────────────────────────────────────────────────────────

/** The SF Symbols TaskFlow's menus use, drawn with their closest lucide equivalents. */
const SF_SYMBOL_ICONS: Record<string, LucideIcon> = {
  archivebox: Archive,
  "arrow.down": ArrowDown,
  "arrow.left": ArrowLeft,
  "arrow.right": ArrowRight,
  "arrow.turn.down.right": CornerDownRight,
  "arrow.turn.up.left": CornerUpLeft,
  "arrow.up": ArrowUp,
  "arrow.up.forward.app": SquareArrowOutUpRight,
  "arrow.uturn.backward": Undo2,
  calendar: Calendar,
  "checkmark.circle": CircleCheck,
  "chevron.down": ChevronDown,
  "chevron.right": ChevronRight,
  circle: Circle,
  "circle.fill": Circle,
  flag: Flag,
  folder: Folder,
  pencil: Pencil,
  plus: Plus,
  "plus.circle": CirclePlus,
  "plus.rectangle": SquarePlus,
  "slider.horizontal.3": SlidersHorizontal,
  "square.and.pencil": SquarePen,
  "square.grid.2x2": LayoutGrid,
  tag: Tag,
  trash: Trash2,
  "tray.full": Inbox,
  "xmark.circle": CircleX,
};

/** Native menu colors onto the design system's support colors. */
const COLOR_CLASS: Record<string, string> = {
  red: "text-support-red",
  orange: "text-support-orange",
  brown: "text-support-orange",
  yellow: "text-support-yellow",
  green: "text-support-green",
  mint: "text-support-green",
  teal: "text-support-blue",
  cyan: "text-support-blue",
  blue: "text-support-blue",
  indigo: "text-support-purple",
  purple: "text-support-purple",
  pink: "text-support-magenta",
  magenta: "text-support-magenta",
  gray: "text-secondary",
  secondary: "text-secondary",
  primary: "text-primary",
};

function colorClass(color: NativeMenuColor): string {
  return (color && COLOR_CLASS[color]) || "text-primary";
}

function symbolName(icon: NativeMenuIcon | undefined): string | undefined {
  if (typeof icon === "string") return icon;
  if (icon && "sfSymbol" in icon) return icon.sfSymbol;
  return undefined;
}

const warnedSymbols = new Set<string>();

function MenuIcon({ icon, color }: { icon?: NativeMenuIcon; color: NativeMenuColor }) {
  const name = symbolName(icon);
  if (!name) return null;
  const Icon = SF_SYMBOL_ICONS[name];
  if (!Icon) {
    if (!warnedSymbols.has(name)) {
      warnedSymbols.add(name);
      console.warn(
        `[TaskFlow web] No browser icon for SF Symbol "${name}"; add it to SF_SYMBOL_ICONS.`,
      );
    }
    return <span aria-hidden className="size-4 shrink-0" />;
  }
  const filled = name.endsWith(".fill");
  return (
    <Icon
      aria-hidden
      className={`shrink-0 ${filled ? "size-3 fill-current" : "size-4"} ${colorClass(color)}`}
    />
  );
}

interface ItemBodyProps {
  icon?: NativeMenuIcon;
  color?: NativeMenuColor;
  iconColor?: NativeMenuColor;
  sublabel?: string;
  children: React.ReactNode;
}

function ItemBody({ icon, color, iconColor, sublabel, children }: ItemBodyProps) {
  return (
    <>
      <MenuIcon icon={icon} color={iconColor ?? color} />
      <span className={`min-w-0 flex-1 ${colorClass(color)}`}>
        {children}
        {sublabel ? <span className="block text-tertiary">{sublabel}</span> : null}
      </span>
    </>
  );
}

/** Run a native-style `onSelect` once the menu has finished closing. */
function afterClose(action: (() => void) | undefined) {
  return () => {
    if (action) window.setTimeout(action, 0);
  };
}

function checkedChange(handler: ((checked: boolean) => void) | undefined) {
  return (checked: boolean | "indeterminate") => handler?.(checked === true);
}

/**
 * SDK toolbars restyle their buttons with React.Children.map, which hands an `asChild`
 * trigger its button as a one-element array. The native trigger copes; Radix's Slot renders
 * an array as nothing, so unwrap it.
 */
function slotChild(children: React.ReactNode): React.ReactNode {
  const items = React.Children.toArray(children);
  return items.length === 1 ? items[0] : children;
}

const MenuDisabledContext = React.createContext(false);

// ── DropdownMenu ─────────────────────────────────────────────────────────────────────────

export function DropdownMenu({
  disabled = false,
  onOpen,
  onClose,
  children,
}: React.ComponentProps<typeof Sdk.DropdownMenu>) {
  return (
    <MenuDisabledContext.Provider value={disabled}>
      <Sdk.CustomDropdownMenu onOpenChange={(open) => (open ? onOpen?.() : onClose?.())}>
        {children}
      </Sdk.CustomDropdownMenu>
    </MenuDisabledContext.Provider>
  );
}

export const DropdownMenuTrigger = React.forwardRef<
  HTMLButtonElement,
  React.ComponentPropsWithoutRef<typeof Sdk.DropdownMenuTrigger>
>(function DropdownMenuTrigger({ disabled, children, ...props }, ref) {
  const menuDisabled = React.useContext(MenuDisabledContext);
  return (
    <Sdk.CustomDropdownMenuTrigger ref={ref} disabled={disabled || menuDisabled} {...props}>
      {props.asChild ? slotChild(children) : children}
    </Sdk.CustomDropdownMenuTrigger>
  );
});

export function DropdownMenuContent({
  side,
  align = "start",
  sideOffset = 8,
  alignOffset,
  children,
}: React.ComponentProps<typeof Sdk.DropdownMenuContent>) {
  return (
    <Sdk.CustomDropdownMenuContent
      side={side}
      align={align}
      sideOffset={sideOffset}
      alignOffset={alignOffset}
    >
      {children}
    </Sdk.CustomDropdownMenuContent>
  );
}

export function DropdownMenuItem({
  accelerator,
  disabled,
  onSelect,
  ...body
}: React.ComponentProps<typeof Sdk.DropdownMenuItem>) {
  return (
    <Sdk.CustomDropdownMenuItem disabled={disabled} onSelect={afterClose(onSelect)}>
      <ItemBody {...body} />
      {accelerator ? (
        <Sdk.CustomDropdownMenuShortcut>{accelerator}</Sdk.CustomDropdownMenuShortcut>
      ) : null}
    </Sdk.CustomDropdownMenuItem>
  );
}

export function DropdownMenuCheckboxItem({
  accelerator,
  disabled,
  checked = false,
  onCheckedChange,
  ...body
}: React.ComponentProps<typeof Sdk.DropdownMenuCheckboxItem>) {
  return (
    <Sdk.CustomDropdownMenuCheckboxItem
      disabled={disabled}
      checked={checked}
      onCheckedChange={checkedChange(onCheckedChange)}
    >
      <ItemBody {...body} />
      {accelerator ? (
        <Sdk.CustomDropdownMenuShortcut>{accelerator}</Sdk.CustomDropdownMenuShortcut>
      ) : null}
    </Sdk.CustomDropdownMenuCheckboxItem>
  );
}

export function DropdownMenuSeparator() {
  return <Sdk.CustomDropdownMenuSeparator />;
}

export function DropdownMenuLabel({
  children,
}: React.ComponentProps<typeof Sdk.DropdownMenuLabel>) {
  return <Sdk.CustomDropdownMenuLabel>{children}</Sdk.CustomDropdownMenuLabel>;
}

export function DropdownMenuGroup({
  children,
}: React.ComponentProps<typeof Sdk.DropdownMenuGroup>) {
  return <Sdk.CustomDropdownMenuGroup>{children}</Sdk.CustomDropdownMenuGroup>;
}

export function DropdownMenuSub({
  label,
  disabled,
  children,
  ...body
}: React.ComponentProps<typeof Sdk.DropdownMenuSub>) {
  return (
    <Sdk.CustomDropdownMenuSub>
      <Sdk.CustomDropdownMenuSubTrigger disabled={disabled}>
        <ItemBody {...body}>{label}</ItemBody>
      </Sdk.CustomDropdownMenuSubTrigger>
      <Sdk.CustomDropdownMenuSubContent>{children}</Sdk.CustomDropdownMenuSubContent>
    </Sdk.CustomDropdownMenuSub>
  );
}

// ── ContextMenu ──────────────────────────────────────────────────────────────────────────

interface ContextMenuState {
  disabled: boolean;
  highlightTrigger: boolean;
  triggerRef: React.RefObject<HTMLElement | null>;
}

const ContextMenuStateContext = React.createContext<ContextMenuState | null>(null);

export function ContextMenu({
  disabled = false,
  highlightTrigger = true,
  onOpen,
  onClose,
  children,
}: React.ComponentProps<typeof Sdk.ContextMenu>) {
  const triggerRef = React.useRef<HTMLElement | null>(null);
  const state = React.useMemo(
    () => ({ disabled, highlightTrigger, triggerRef }),
    [disabled, highlightTrigger],
  );
  return (
    <ContextMenuStateContext.Provider value={state}>
      <Sdk.CustomContextMenu
        onOpenChange={(open) => {
          if (open) {
            onOpen?.();
            return;
          }
          // Same highlight attribute the native ContextMenu sets while its menu is up.
          triggerRef.current?.removeAttribute("data-context-menu-open");
          onClose?.();
        }}
      >
        {children}
      </Sdk.CustomContextMenu>
    </ContextMenuStateContext.Provider>
  );
}

export function ContextMenuTrigger({
  asChild,
  children,
}: React.ComponentProps<typeof Sdk.ContextMenuTrigger>) {
  const state = React.useContext(ContextMenuStateContext);
  return (
    <Sdk.CustomContextMenuTrigger
      asChild={asChild}
      disabled={state?.disabled}
      onContextMenu={(event) => {
        if (!state || state.disabled) return;
        const element = event.currentTarget as HTMLElement;
        state.triggerRef.current = element;
        if (state.highlightTrigger && element.tagName !== "TR") {
          element.setAttribute("data-context-menu-open", "");
        }
      }}
    >
      {asChild ? slotChild(children) : children}
    </Sdk.CustomContextMenuTrigger>
  );
}

export function ContextMenuContent({
  children,
}: React.ComponentProps<typeof Sdk.ContextMenuContent>) {
  return <Sdk.CustomContextMenuContent>{children}</Sdk.CustomContextMenuContent>;
}

export function ContextMenuItem({
  accelerator,
  disabled,
  onSelect,
  ...body
}: React.ComponentProps<typeof Sdk.ContextMenuItem>) {
  return (
    <Sdk.CustomContextMenuItem disabled={disabled} onSelect={afterClose(onSelect)}>
      <ItemBody {...body} />
      {accelerator ? (
        <Sdk.CustomContextMenuShortcut>{accelerator}</Sdk.CustomContextMenuShortcut>
      ) : null}
    </Sdk.CustomContextMenuItem>
  );
}

export function ContextMenuCheckboxItem({
  accelerator,
  disabled,
  checked = false,
  onCheckedChange,
  ...body
}: React.ComponentProps<typeof Sdk.ContextMenuCheckboxItem>) {
  return (
    <Sdk.CustomContextMenuCheckboxItem
      disabled={disabled}
      checked={checked}
      onCheckedChange={checkedChange(onCheckedChange)}
    >
      <ItemBody {...body} />
      {accelerator ? (
        <Sdk.CustomContextMenuShortcut>{accelerator}</Sdk.CustomContextMenuShortcut>
      ) : null}
    </Sdk.CustomContextMenuCheckboxItem>
  );
}

export function ContextMenuSeparator() {
  return <Sdk.CustomContextMenuSeparator />;
}

export function ContextMenuLabel({ children }: React.ComponentProps<typeof Sdk.ContextMenuLabel>) {
  return <Sdk.CustomContextMenuLabel>{children}</Sdk.CustomContextMenuLabel>;
}

export function ContextMenuGroup({ children }: React.ComponentProps<typeof Sdk.ContextMenuGroup>) {
  return <Sdk.CustomContextMenuGroup>{children}</Sdk.CustomContextMenuGroup>;
}

export function ContextMenuSub({
  label,
  disabled,
  children,
  ...body
}: React.ComponentProps<typeof Sdk.ContextMenuSub>) {
  return (
    <Sdk.CustomContextMenuSub>
      <Sdk.CustomContextMenuSubTrigger disabled={disabled}>
        <ItemBody {...body}>{label}</ItemBody>
      </Sdk.CustomContextMenuSubTrigger>
      <Sdk.CustomContextMenuSubContent>{children}</Sdk.CustomContextMenuSubContent>
    </Sdk.CustomContextMenuSub>
  );
}

// ── Select ───────────────────────────────────────────────────────────────────────────────

export function Select({
  value,
  defaultValue,
  onValueChange,
  disabled,
  children,
}: React.ComponentProps<typeof Sdk.Select>) {
  return (
    <Sdk.CustomSelect
      value={value}
      defaultValue={defaultValue}
      onValueChange={onValueChange}
      disabled={disabled}
    >
      {children}
    </Sdk.CustomSelect>
  );
}

export const SelectTrigger = React.forwardRef<
  HTMLButtonElement,
  React.ComponentPropsWithoutRef<typeof Sdk.SelectTrigger>
>(function SelectTrigger({ variant, size, shape, hideChevron, className, ...props }, ref) {
  // The DOM trigger has no "filled" look, pill shape or chevron switch; approximate them.
  const classes = [
    className,
    shape === "pill" ? "rounded-full" : "",
    hideChevron ? "[&>svg:last-child]:hidden" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <Sdk.CustomSelectTrigger
      ref={ref}
      variant={variant === "filled" ? "default" : variant}
      size={size}
      className={classes}
      {...props}
    />
  );
});

export function SelectValue({
  placeholder,
  className,
}: React.ComponentProps<typeof Sdk.SelectValue>) {
  return <Sdk.CustomSelectValue placeholder={placeholder} className={className} />;
}

export function SelectContent({ children }: React.ComponentProps<typeof Sdk.SelectContent>) {
  return <Sdk.CustomSelectContent>{children}</Sdk.CustomSelectContent>;
}

export function SelectItem({
  value,
  sublabel,
  icon,
  disabled,
  children,
}: React.ComponentProps<typeof Sdk.SelectItem>) {
  return (
    <Sdk.CustomSelectItem value={value} disabled={disabled}>
      <ItemBody icon={icon} sublabel={sublabel}>
        {children}
      </ItemBody>
    </Sdk.CustomSelectItem>
  );
}

export function SelectGroup({ children }: React.ComponentProps<typeof Sdk.SelectGroup>) {
  return <Sdk.CustomSelectGroup>{children}</Sdk.CustomSelectGroup>;
}

export function SelectLabel({ children }: React.ComponentProps<typeof Sdk.SelectLabel>) {
  return <Sdk.CustomSelectLabel>{children}</Sdk.CustomSelectLabel>;
}

export function SelectSeparator() {
  return <Sdk.CustomSelectSeparator />;
}

// ── SplitView ────────────────────────────────────────────────────────────────────────────

/** Below this width the sidebar would squeeze the board to a sliver, so it starts tucked away. */
const NARROW_SCREEN = "(max-width: 700px)";

function subscribeToNarrowScreen(onChange: () => void) {
  const query = window.matchMedia(NARROW_SCREEN);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function isNarrowScreen() {
  return window.matchMedia(NARROW_SCREEN).matches;
}

/**
 * The desktop window is always wide enough for the sidebar and has no toggle for it. In a
 * browser the sidebar gets the SDK's pinned toggle, and on a phone it starts collapsed and
 * collapses again after each navigation, i.e. once a board or card has been picked.
 */
function WebSplitView({
  sidebarCollapsed,
  defaultSidebarCollapsed,
  onSidebarCollapsedChange,
  children,
  ...props
}: React.ComponentProps<typeof Sdk.SplitView>) {
  const narrow = React.useSyncExternalStore(subscribeToNarrowScreen, isNarrowScreen);
  const controlled = sidebarCollapsed !== undefined;
  const [collapsed, setCollapsed] = React.useState(
    () => defaultSidebarCollapsed ?? isNarrowScreen(),
  );

  React.useEffect(() => {
    if (controlled || !narrow) return;
    const collapse = () => setCollapsed(true);
    window.addEventListener(NAVIGATED_EVENT, collapse);
    return () => window.removeEventListener(NAVIGATED_EVENT, collapse);
  }, [controlled, narrow]);

  return (
    <Sdk.SplitView
      {...props}
      sidebarCollapsed={controlled ? sidebarCollapsed : collapsed}
      onSidebarCollapsedChange={(next) => {
        if (!controlled) setCollapsed(next);
        onSidebarCollapsedChange?.(next);
      }}
    >
      {children}
      {props.sidebar !== undefined ? <Sdk.SplitView.SidebarToggle /> : null}
    </Sdk.SplitView>
  );
}

export const SplitView = Object.assign(WebSplitView, {
  SidebarToggle: Sdk.SplitView.SidebarToggle,
  InspectorToggle: Sdk.SplitView.InspectorToggle,
});
