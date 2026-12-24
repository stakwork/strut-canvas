---
name: Products and Subsystems
description: How Products and recursive Subsystems model a living system on the Infinite Canvas and connect to Initiatives.
parents:
  - Canvas Planning
---
# Products and Subsystems

Products and Subsystems model the living system that Infinite Canvas initiatives build and change.

## Core concepts

- **Product:** A persistent product (such as *Stakwork*) with a mission, tagline, and linked workspaces. A product stays alive across many initiatives.
- **Subsystem:** A functional part of a product, modeled recursively. A top-level subsystem (such as *Lightning & Payments*) can contain smaller child subsystems (such as *LSP & Router* or *Treasury Ledger*) via `CONTAINS`. Every subsystem is a graph node with `name`, `ref`, `summary`, and `state` (`live`, `choke`, or `open`).
- **Flows (`FLOWS_TO`):** Directed edges between subsystems showing how work, data, or money moves through the system. Each edge carries a `signal` label and a `kind` (`live` for working, `manual` for a bottleneck, `open` for a missing link).

## Connecting to work

- **`Product` -> `CONTAINS` -> `Subsystem`:** Defines the top-level structure of the product.
- **`Subsystem` -> `CONTAINS` -> `Subsystem`:** Nests finer-grained subsystems inside a parent subsystem.
- **`Product` -> `HAS_INITIATIVE` -> `Initiative`:** Groups initiatives belonging to a product.
- **`Initiative` -> `BUILDS` -> `Subsystem`:** Connects an initiative directly to the exact subsystem it builds or fixes.
- **`Initiative` -> `DEPENDS_ON` -> `Initiative`:** Shows which initiatives can run in parallel and which are waiting on upstream work.

## Relationship to `SysComponent`

`Subsystem` models what a product does and needs, including pieces not built yet. `SysComponent` remains dedicated to auto-discovered infrastructure and security scanner services.
