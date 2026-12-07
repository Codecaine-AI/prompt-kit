import { placeOf } from "@codecaine-ai/design-system/place";
import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import type { NavItemConfig } from "../../types";

/** Rows under the section that holds the current page, labelled by the parent's name. Nests for a third level. */
export const SubNav = <M>(h: Html.H<M>, label: string, items: ReadonlyArray<NavItemConfig>): View.Content<M> =>
  h.div
    .class("ds-subnav")
    .attr("role", "group")
    .attr("aria-label", label)
    .children(
      ...items.flatMap((item) => [
        h.a
          .key(item.id)
          .class("ds-subnav-item")
          .attrs(item.place === undefined ? {} : placeOf(item.place))
          .attr("href", item.href)
          .attr("aria-current", item.current ? "page" : undefined)
          .attr("data-active", item.active && !item.current ? "true" : undefined)
          .children(item.label),
        item.children !== undefined && item.children.length > 0 && (item.current || item.active) && SubNav(h, item.label, item.children),
      ]),
    );
