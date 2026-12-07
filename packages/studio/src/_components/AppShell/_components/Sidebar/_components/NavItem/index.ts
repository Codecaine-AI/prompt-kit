import { placeOf } from "@codecaine-ai/design-system/place";
import type { Html } from "@effect/ui/html";
import { Icon } from "../../../../../Icon";
import type { NavItemConfig } from "../../types";

/** One top-level nav row. In the icon rail the label is hidden, so the row carries a native tooltip. */
export const NavItem = <M>(h: Html.H<M>, item: NavItemConfig, collapsed: boolean) =>
  h.a
    .class("ds-nav-item")
    .attrs(item.place === undefined ? {} : placeOf(item.place))
    .attr("href", item.href)
    .attr("aria-current", item.current ? "page" : undefined)
    .attr("data-active", item.active && !item.current ? "true" : undefined)
    .attr("title", collapsed ? item.label : undefined)
    .children(
      item.icon !== undefined && h.span.class("ds-nav-icon").attr("aria-hidden", "true").children(Icon(h, item.icon)),
      h.span.class("ds-nav-label").children(item.label),
    );
