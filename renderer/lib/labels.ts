/**
 * Presentation details for board labels.
 *
 * A label's color is a design-system badge color. Native menus take their own color
 * names, so `LABEL_MENU_COLOR` bridges the two for menu icon tints.
 */

import type { LabelColor } from "./types";

export const LABEL_COLORS: readonly LabelColor[] = [
  "blue",
  "green",
  "yellow",
  "orange",
  "red",
  "purple",
  "magenta",
];

export const LABEL_COLOR_NAMES: Record<LabelColor, string> = {
  blue: "Blue",
  green: "Green",
  yellow: "Yellow",
  orange: "Orange",
  red: "Red",
  purple: "Purple",
  magenta: "Magenta",
};

/** Badge color to the closest native menu icon color. */
export const LABEL_MENU_COLOR: Record<LabelColor, string> = {
  blue: "blue",
  green: "green",
  yellow: "yellow",
  orange: "orange",
  red: "red",
  purple: "purple",
  magenta: "pink",
};
