---
name: Products and Subsystems
description: How Products and recursive Subsystems model a living system on the Infinite Canvas and connect to Initiatives.
parents:
  - Canvas Planning
---
# Products and Subsystems

Products and Subsystems model the living system that Infinite Canvas initiatives build and change.

## Core concepts

- **Product:** A persistent product with a mission, tagline, and linked workspaces. Optional `layer` (freeform swimlane band name defined by each organization's graph), `layer_order` (integer controlling band display order), and `order` (integer controlling product order within its band) place it on the Level 0 Company Schematic. A product stays alive across many initiatives.
- **Subsystem:** A functional part of a product, modeled recursively. A top-level subsystem can contain smaller child subsystems via `CONTAINS`. Every subsystem is a graph node with `name`, `ref`, `summary`, and `state` (`live`, `choke`, or `open`), plus optional `featured_layer` and `featured_layer_order` to pin a shared subsystem onto any graph-defined Level 0 swimlane band without creating a duplicate `Product`.
- **Flows (`FLOWS_TO`):** Directed edges between subsystems showing how work, data, or money moves through the system. Each edge carries a `signal` label and a `kind` (`live` for working, `manual` for a bottleneck, `open` for a missing link).

## Connecting to work

- **`Product` -> `CONTAINS` -> `Subsystem`:** Defines the top-level structure of the product.
- **`Subsystem` -> `CONTAINS` -> `Subsystem`:** Nests finer-grained subsystems inside a parent subsystem.
- **`Product` -> `HAS_INITIATIVE` -> `Initiative`:** Groups initiatives belonging to a product.
- **`Initiative` -> `BUILDS` -> `Subsystem`:** Connects an initiative directly to the exact subsystem it builds or fixes.
- **`Initiative` -> `DEPENDS_ON` -> `Initiative`:** Shows which initiatives can run in parallel and which are waiting on upstream work.

## Level 0 Company Schematic

Above individual Product schematics, the Company Schematic renders a completely generic, graph-driven map of an organization's products and shared subsystems grouped into swimlane bands:

- **Graph-driven swimlanes (no hardcoded bands):** Every organization defines its own band names in graph data via `Product.layer` and `Subsystem.featured_layer` (for example, *Customer-Facing*, *Core Platform*, *Shared Infrastructure*). The UI renders whatever bands exist in the graph — sorted by `Product.layer_order` / `Subsystem.featured_layer_order` (falling back to alphabetical order) — and orders cards within each band by `order`. Adding, renaming, or reordering a band requires only updating graph properties, never code.
- **Pinning shared subsystems (`featured_layer`):** Shared infrastructure or cross-cutting layers stay as `Subsystem` nodes under their owning `Product` and set `featured_layer` (and optionally `featured_layer_order`) to appear as a card in a Level 0 band without duplicating `Product` nodes. Clicking a pinned subsystem opens its Level 2 circuit directly.
- **Cross-product `FLOWS_TO` rollups:** Directed `FLOWS_TO` edges whose source and target subsystems belong to different `Product` nodes (or pinned Level 0 subsystems) roll up automatically into Level 0 arrows between bands and cards, preserving their `signal` label and `kind` styling (`live`, `manual`, `open`). Product cards also roll up their contained subsystems' `live` / `choke` / `open` counts.

## Relationship to `SysComponent`

`Subsystem` models what a product does and needs, including pieces not built yet. `SysComponent` remains dedicated to auto-discovered infrastructure and security scanner services.
