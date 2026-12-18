import React, { useMemo, useRef, useState } from 'react';
import {
  Crosshair,
  GitBranch,
  Home,
  Maximize2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  buildAncestorTree,
  buildDescendantTree,
  formatLifespan,
  formatPersonName,
  formatPlaceHierarchy,
  getSpouses,
  type AncestorTreeNode,
  type DescendantTreeNode,
} from '../genealogy/treeMath';
import type { ChartMode, Gender, GenealogyArchive, Person } from '../genealogy/types';

interface FamilyTreeCanvasProps {
  readonly archive: GenealogyArchive;
  readonly focusPersonId: string;
  readonly selectedPersonId: string | null;
  readonly chartMode: ChartMode;
  readonly onChartModeChange: (mode: ChartMode) => void;
  readonly onSelectPerson: (personId: string) => void;
  readonly onFocusPerson: (personId: string) => void;
}

interface PositionedNode {
  readonly key: string;
  readonly person: Person;
  readonly x: number;
  readonly y: number;
  readonly isFocus?: boolean;
  readonly isSpouseBadge?: boolean;
}

interface PositionedEdge {
  readonly key: string;
  readonly d: string;
  readonly dashed?: boolean;
}

const NODE_W = 216;
const NODE_H = 82;
const H_GAP = 32;
const V_GAP = 64;

function genderColor(gender: Gender): string {
  if (gender === 'M') return 'var(--gramps-male)';
  if (gender === 'F') return 'var(--gramps-female)';
  if (gender === 'X') return 'var(--gramps-other)';
  return 'var(--gramps-unknown)';
}

function truncateText(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function layoutPedigree(root: AncestorTreeNode): {
  nodes: PositionedNode[];
  edges: PositionedEdge[];
  width: number;
  height: number;
} {
  const nodes: PositionedNode[] = [];
  const edges: PositionedEdge[] = [];
  const colWidth = NODE_W + 72;
  let leafCursor = 0;

  const place = (node: AncestorTreeNode, depth: number, pathKey: string): { x: number; y: number } => {
    const x = 48 + depth * colWidth;
    if (node.parents.length === 0) {
      const y = 48 + leafCursor * (NODE_H + 26);
      leafCursor += 1;
      nodes.push({
        key: `${pathKey}-${node.person.id}`,
        person: node.person,
        x,
        y,
        isFocus: depth === 0,
      });
      return { x, y };
    }

    const parentCoords = node.parents.map((parent, idx) =>
      place(parent, depth + 1, `${pathKey}-${idx}`),
    );
    const minY = Math.min(...parentCoords.map((c) => c.y));
    const maxY = Math.max(...parentCoords.map((c) => c.y));
    const y = (minY + maxY) / 2;

    nodes.push({
      key: `${pathKey}-${node.person.id}`,
      person: node.person,
      x,
      y,
      isFocus: depth === 0,
    });

    const sx = x + NODE_W;
    const sy = y + NODE_H / 2;
    for (let i = 0; i < parentCoords.length; i += 1) {
      const target = parentCoords[i]!;
      const tx = target.x;
      const ty = target.y + NODE_H / 2;
      const midX = sx + (tx - sx) * 0.5;
      edges.push({
        key: `ped-${pathKey}-${i}`,
        d: `M ${sx} ${sy} C ${midX} ${sy}, ${midX} ${ty}, ${tx} ${ty}`,
      });
    }

    return { x, y };
  };

  place(root, 0, 'root');
  const maxX = Math.max(...nodes.map((n) => n.x + NODE_W), 600) + 60;
  const maxY = Math.max(...nodes.map((n) => n.y + NODE_H), 420) + 60;
  return { nodes, edges, width: maxX, height: maxY };
}

function layoutDescendants(root: DescendantTreeNode): {
  nodes: PositionedNode[];
  edges: PositionedEdge[];
  width: number;
  height: number;
} {
  const nodes: PositionedNode[] = [];
  const edges: PositionedEdge[] = [];
  const unitW = NODE_W + H_GAP;
  let leafX = 48;

  const place = (
    node: DescendantTreeNode,
    depth: number,
    pathKey: string,
  ): { centerX: number; topY: number; coupleCenterX: number } => {
    const topY = 48 + depth * (NODE_H + V_GAP);
    const primarySpouse = node.spouses[0];
    const coupleWidth = primarySpouse ? NODE_W * 2 + 24 : NODE_W;

    if (node.children.length === 0) {
      const leftX = leafX;
      leafX += coupleWidth + H_GAP;
      nodes.push({
        key: `${pathKey}-${node.person.id}`,
        person: node.person,
        x: leftX,
        y: topY,
        isFocus: depth === 0,
      });
      if (primarySpouse) {
        const spX = leftX + NODE_W + 24;
        nodes.push({
          key: `${pathKey}-sp-${primarySpouse.id}`,
          person: primarySpouse,
          x: spX,
          y: topY,
          isSpouseBadge: true,
        });
        edges.push({
          key: `mar-${pathKey}`,
          d: `M ${leftX + NODE_W} ${topY + NODE_H / 2} L ${spX} ${topY + NODE_H / 2}`,
          dashed: true,
        });
      }
      const coupleCenterX = primarySpouse ? leftX + NODE_W + 12 : leftX + NODE_W / 2;
      return { centerX: leftX + NODE_W / 2, topY, coupleCenterX };
    }

    const childAnchors = node.children.map((child, idx) =>
      place(child, depth + 1, `${pathKey}-${idx}`),
    );
    const spanMin = Math.min(...childAnchors.map((a) => a.centerX));
    const spanMax = Math.max(...childAnchors.map((a) => a.centerX));
    const midSpan = (spanMin + spanMax) / 2;
    const leftX = Math.max(48, midSpan - coupleWidth / 2);
    // Prevent leafX from lagging behind wide couples
    leafX = Math.max(leafX, leftX + coupleWidth + H_GAP);

    nodes.push({
      key: `${pathKey}-${node.person.id}`,
      person: node.person,
      x: leftX,
      y: topY,
      isFocus: depth === 0,
    });

    let coupleCenterX = leftX + NODE_W / 2;
    if (primarySpouse) {
      const spX = leftX + NODE_W + 24;
      nodes.push({
        key: `${pathKey}-sp-${primarySpouse.id}`,
        person: primarySpouse,
        x: spX,
        y: topY,
        isSpouseBadge: true,
      });
      edges.push({
        key: `mar-${pathKey}`,
        d: `M ${leftX + NODE_W} ${topY + NODE_H / 2} L ${spX} ${topY + NODE_H / 2}`,
        dashed: true,
      });
      coupleCenterX = leftX + NODE_W + 12;
    }

    const startY = primarySpouse ? topY + NODE_H / 2 : topY + NODE_H;
    const midY = topY + NODE_H + V_GAP * 0.5;
    for (let i = 0; i < childAnchors.length; i += 1) {
      const child = childAnchors[i]!;
      edges.push({
        key: `desc-${pathKey}-${i}`,
        d: `M ${coupleCenterX} ${startY} L ${coupleCenterX} ${midY} L ${child.centerX} ${midY} L ${child.centerX} ${child.topY}`,
      });
    }

    return { centerX: leftX + NODE_W / 2, topY, coupleCenterX };
  };

  place(root, 0, 'desc');
  const maxX = Math.max(...nodes.map((n) => n.x + NODE_W), unitW * 3) + 60;
  const maxY = Math.max(...nodes.map((n) => n.y + NODE_H), 420) + 60;
  return { nodes, edges, width: maxX, height: maxY };
}

function layoutHourglass(
  archive: GenealogyArchive,
  focusPersonId: string,
): {
  nodes: PositionedNode[];
  edges: PositionedEdge[];
  width: number;
  height: number;
} {
  const ancRoot = buildAncestorTree(archive, focusPersonId, 3);
  const descRoot = buildDescendantTree(archive, focusPersonId, 2);
  if (!ancRoot || !descRoot) {
    return { nodes: [], edges: [], width: 700, height: 420 };
  }

  const nodes: PositionedNode[] = [];
  const edges: PositionedEdge[] = [];

  // Build ancestor layers upward: gen 1, gen 2, gen 3
  const ancLayers: Array<Array<{ person: Person; childRefX?: number }>> = [];
  const collectUp = (node: AncestorTreeNode, depth: number) => {
    if (depth > 0) {
      if (!ancLayers[depth - 1]) ancLayers[depth - 1] = [];
      ancLayers[depth - 1]!.push({ person: node.person });
    }
    for (const parent of node.parents) {
      collectUp(parent, depth + 1);
    }
  };
  collectUp(ancRoot, 0);

  const topGenCount = ancLayers.length;
  const maxRowWidth = Math.max(
    ancLayers.reduce((m, row) => Math.max(m, row.length), 1),
    Math.max(1, descRoot.children.length),
    2,
  );
  const canvasW = Math.max(820, maxRowWidth * (NODE_W + H_GAP) + 140);
  const centerX = canvasW / 2;

  const focusRowY = 56 + topGenCount * (NODE_H + V_GAP);
  const spouses = getSpouses(archive, focusPersonId);
  const primarySpouse = spouses[0];

  // Focus person & spouse on center row
  const focusX = primarySpouse ? centerX - NODE_W - 16 : centerX - NODE_W / 2;
  nodes.push({
    key: `hg-focus-${ancRoot.person.id}`,
    person: ancRoot.person,
    x: focusX,
    y: focusRowY,
    isFocus: true,
  });

  if (primarySpouse) {
    const spX = centerX + 16;
    nodes.push({
      key: `hg-spouse-${primarySpouse.id}`,
      person: primarySpouse,
      x: spX,
      y: focusRowY,
      isSpouseBadge: true,
    });
    edges.push({
      key: 'hg-marriage',
      d: `M ${focusX + NODE_W} ${focusRowY + NODE_H / 2} L ${spX} ${focusRowY + NODE_H / 2}`,
      dashed: true,
    });
  }

  // Place ancestor subtree top-down by slot width so branches never overlap
  const placeAncestorSubtree = (
    node: AncestorTreeNode,
    depth: number,
    slotLeft: number,
    slotRight: number,
    childCenterX: number,
    childTopY: number,
    pathKey: string,
  ) => {
    const rowY = focusRowY - depth * (NODE_H + V_GAP);
    const x = (slotLeft + slotRight) / 2 - NODE_W / 2;
    nodes.push({
      key: `hg-anc-${pathKey}-${node.person.id}`,
      person: node.person,
      x,
      y: rowY,
    });

    const nodeCenterX = x + NODE_W / 2;
    const nodeBottomY = rowY + NODE_H;
    const midY = (nodeBottomY + childTopY) / 2;
    edges.push({
      key: `hg-up-${pathKey}`,
      d: `M ${childCenterX} ${childTopY} L ${childCenterX} ${midY} L ${nodeCenterX} ${midY} L ${nodeCenterX} ${nodeBottomY}`,
    });

    if (node.parents.length > 0) {
      const subSpan = (slotRight - slotLeft) / node.parents.length;
      node.parents.forEach((parent, idx) => {
        placeAncestorSubtree(
          parent,
          depth + 1,
          slotLeft + idx * subSpan,
          slotLeft + (idx + 1) * subSpan,
          nodeCenterX,
          rowY,
          `${pathKey}-${idx}`,
        );
      });
    }
  };

  if (ancRoot.parents.length > 0) {
    const span = (canvasW - 80) / ancRoot.parents.length;
    ancRoot.parents.forEach((parent, idx) => {
      placeAncestorSubtree(
        parent,
        1,
        40 + idx * span,
        40 + (idx + 1) * span,
        focusX + NODE_W / 2,
        focusRowY,
        `p${idx}`,
      );
    });
  }

  // Place children & grandchildren downward
  let maxY = focusRowY + NODE_H + 64;
  if (descRoot.children.length > 0) {
    const childRowY = focusRowY + NODE_H + V_GAP;
    const totalChildW =
      descRoot.children.length * NODE_W + (descRoot.children.length - 1) * H_GAP;
    const startX = centerX - totalChildW / 2;
    const originX = primarySpouse ? centerX : focusX + NODE_W / 2;
    const originY = primarySpouse ? focusRowY + NODE_H / 2 : focusRowY + NODE_H;
    const midY = focusRowY + NODE_H + V_GAP * 0.5;

    descRoot.children.forEach((child, idx) => {
      const cx = startX + idx * (NODE_W + H_GAP);
      nodes.push({
        key: `hg-child-${idx}-${child.person.id}`,
        person: child.person,
        x: cx,
        y: childRowY,
      });
      edges.push({
        key: `hg-down-${idx}`,
        d: `M ${originX} ${originY} L ${originX} ${midY} L ${cx + NODE_W / 2} ${midY} L ${cx + NODE_W / 2} ${childRowY}`,
      });
      maxY = Math.max(maxY, childRowY + NODE_H + 64);

      if (child.children.length > 0) {
        const gRowY = childRowY + NODE_H + V_GAP;
        const gStartX = cx + NODE_W / 2 - (child.children.length * (NODE_W + 18)) / 2 + 9;
        child.children.forEach((gc, gIdx) => {
          const gx = gStartX + gIdx * (NODE_W + 18);
          nodes.push({
            key: `hg-gc-${idx}-${gIdx}-${gc.person.id}`,
            person: gc.person,
            x: gx,
            y: gRowY,
          });
          const gMidY = childRowY + NODE_H + V_GAP * 0.5;
          edges.push({
            key: `hg-gc-edge-${idx}-${gIdx}`,
            d: `M ${cx + NODE_W / 2} ${childRowY + NODE_H} L ${cx + NODE_W / 2} ${gMidY} L ${gx + NODE_W / 2} ${gMidY} L ${gx + NODE_W / 2} ${gRowY}`,
          });
          maxY = Math.max(maxY, gRowY + NODE_H + 64);
        });
      }
    });
  }

  // Normalize x coordinates so nothing goes negative
  const minX = Math.min(...nodes.map((n) => n.x), 40);
  const shiftX = minX < 32 ? 32 - minX : 0;
  const shiftedNodes =
    shiftX > 0 ? nodes.map((n) => ({ ...n, x: n.x + shiftX })) : nodes;
  const shiftedEdges =
    shiftX > 0
      ? edges.map((e) => ({
          ...e,
          d: e.d.replace(/([MLC])\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g, (_m, cmd, xStr, yStr) => {
            return `${cmd} ${(Number.parseFloat(xStr) + shiftX).toFixed(1)} ${yStr}`;
          }),
        }))
      : edges;
  const finalW = Math.max(...shiftedNodes.map((n) => n.x + NODE_W), canvasW) + 60;

  return { nodes: shiftedNodes, edges: shiftedEdges, width: finalW, height: maxY };
}

export const FamilyTreeCanvas: React.FC<FamilyTreeCanvasProps> = ({
  archive,
  focusPersonId,
  selectedPersonId,
  chartMode,
  onChartModeChange,
  onSelectPerson,
  onFocusPerson,
}) => {
  const [zoom, setZoom] = useState(0.95);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null,
  );

  const layout = useMemo(() => {
    if (chartMode === 'ancestors') {
      const root = buildAncestorTree(archive, focusPersonId, 4);
      return root
        ? layoutPedigree(root)
        : { nodes: [], edges: [], width: 700, height: 420 };
    }
    if (chartMode === 'descendants') {
      const root = buildDescendantTree(archive, focusPersonId, 4);
      return root
        ? layoutDescendants(root)
        : { nodes: [], edges: [], width: 700, height: 420 };
    }
    return layoutHourglass(archive, focusPersonId);
  }, [archive, focusPersonId, chartMode]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-tree-node="true"]')) return;
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    setPan({
      x: dragRef.current.origX + (e.clientX - dragRef.current.startX),
      y: dragRef.current.origY + (e.clientY - dragRef.current.startY),
    });
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const resetView = () => {
    setZoom(0.95);
    setPan({ x: 0, y: 0 });
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Chart toolbar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5"
        style={{
          borderColor: 'var(--gramps-border)',
          backgroundColor: 'var(--gramps-surface)',
        }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex rounded-lg border p-0.5"
            style={{
              borderColor: 'var(--gramps-border)',
              backgroundColor: 'var(--gramps-surface-alt)',
            }}
            role="tablist"
            aria-label="Chart layout mode"
          >
            {(
              [
                { id: 'hourglass', label: 'Hourglass' },
                { id: 'ancestors', label: 'Ancestors' },
                { id: 'descendants', label: 'Descendants' },
              ] as const
            ).map((opt) => {
              const active = chartMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`gramps-chart-mode-${opt.id}`}
                  onClick={() => {
                    onChartModeChange(opt.id);
                    resetView();
                  }}
                  className="rounded-md px-3 py-1 text-xs font-medium transition-colors"
                  style={
                    active
                      ? {
                          backgroundColor: 'var(--gramps-primary)',
                          color: 'var(--gramps-bg)',
                        }
                      : { color: 'var(--gramps-ink-muted)' }
                  }
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <label className="flex items-center gap-1.5 text-xs" style={{ color: 'var(--gramps-ink-muted)' }}>
            <GitBranch className="h-3.5 w-3.5" />
            <span>Root:</span>
            <select
              aria-label="Tree focus person"
              data-testid="gramps-tree-focus-select"
              className="gramps-input py-1 text-xs"
              value={focusPersonId}
              onChange={(e) => {
                onFocusPerson(e.target.value);
                resetView();
              }}
            >
              {archive.people.map((p) => (
                <option key={p.id} value={p.id}>
                  {formatPersonName(p)} ({p.id})
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex items-center gap-1.5">
          {focusPersonId !== archive.homePersonId && archive.homePersonId && (
            <button
              type="button"
              onClick={() => {
                onFocusPerson(archive.homePersonId);
                onSelectPerson(archive.homePersonId);
                resetView();
              }}
              className="gramps-btn-secondary inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium"
              title="Return to Home Person"
            >
              <Home className="h-3.5 w-3.5" />
              Home Person
            </button>
          )}
          <button
            type="button"
            aria-label="Zoom out"
            onClick={() => setZoom((z) => Math.max(0.45, Number((z - 0.12).toFixed(2))))}
            className="gramps-btn-secondary rounded-md p-1.5"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span
            className="min-w-[3rem] text-center text-xs tabular-nums"
            style={{ color: 'var(--gramps-ink-muted)' }}
          >
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => setZoom((z) => Math.min(1.65, Number((z + 0.12).toFixed(2))))}
            className="gramps-btn-secondary rounded-md p-1.5"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label="Reset zoom and pan"
            onClick={resetView}
            className="gramps-btn-secondary inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            Fit
          </button>
        </div>
      </div>

      {/* Interactive SVG viewport */}
      <div
        className="gramps-canvas-grid relative flex-1 cursor-grab overflow-auto active:cursor-grabbing"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <div
          className="inline-block min-h-full min-w-full p-4"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: 'top center',
            transition: dragRef.current ? 'none' : 'transform 120ms ease-out',
          }}
        >
          <svg
            width={layout.width}
            height={layout.height}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            className="mx-auto block select-none"
            role="img"
            aria-label={`${chartMode} family tree chart`}
            data-testid="gramps-tree-svg"
          >
            {/* Connecting lineage lines */}
            <g>
              {layout.edges.map((edge) => (
                <path
                  key={edge.key}
                  d={edge.d}
                  fill="none"
                  stroke="var(--gramps-link-stroke)"
                  strokeWidth={edge.dashed ? 2 : 1.8}
                  strokeDasharray={edge.dashed ? '5 4' : undefined}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ))}
            </g>

            {/* Archival person cards */}
            <g>
              {layout.nodes.map((item) => {
                const { person, x, y } = item;
                const isSelected = selectedPersonId === person.id;
                const isHome = archive.homePersonId === person.id;
                const placeLabel = formatPlaceHierarchy(archive, person.birthPlaceId);
                const subtitle = person.occupation || placeLabel || (person.living ? 'Living' : '');

                return (
                  <g
                    key={item.key}
                    data-tree-node="true"
                    data-testid={`gramps-tree-node-${person.id}`}
                    transform={`translate(${x}, ${y})`}
                    onClick={() => onSelectPerson(person.id)}
                    onDoubleClick={() => onFocusPerson(person.id)}
                    className="cursor-pointer"
                  >
                    <rect
                      width={NODE_W}
                      height={NODE_H}
                      rx={10}
                      fill="var(--gramps-surface)"
                      stroke={
                        isSelected
                          ? 'var(--gramps-accent)'
                          : item.isFocus
                            ? 'var(--gramps-primary)'
                            : 'var(--gramps-border-strong)'
                      }
                      strokeWidth={isSelected ? 2.4 : item.isFocus ? 2 : 1.2}
                    />
                    {/* Left gender stripe */}
                    <rect
                      x={0}
                      y={0}
                      width={6}
                      height={NODE_H}
                      rx={3}
                      fill={genderColor(person.gender)}
                    />
                    {/* Gramps ID + Home indicator */}
                    <text
                      x={16}
                      y={19}
                      fontSize={10}
                      fontWeight={600}
                      fill="var(--gramps-ink-muted)"
                      style={{ fontFamily: 'ui-monospace, monospace' }}
                    >
                      {person.id}
                      {isHome ? ' · ★ HOME' : ''}
                    </text>

                    {/* Quick recenter button hint */}
                    {person.id !== focusPersonId && (
                      <g
                        transform={`translate(${NODE_W - 24}, 8)`}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          onFocusPerson(person.id);
                          onSelectPerson(person.id);
                        }}
                      >
                        <title>Focus tree on {formatPersonName(person)}</title>
                        <rect
                          width={18}
                          height={18}
                          rx={4}
                          fill="var(--gramps-surface-alt)"
                        />
                        <circle
                          cx={9}
                          cy={9}
                          r={3.5}
                          fill="none"
                          stroke="var(--gramps-ink-muted)"
                          strokeWidth={1.3}
                        />
                      </g>
                    )}

                    {/* Full name */}
                    <text
                      x={16}
                      y={41}
                      fontSize={13.5}
                      fontWeight={700}
                      fill="var(--gramps-ink)"
                      style={{ fontFamily: 'var(--gramps-font-serif)' }}
                    >
                      {truncateText(formatPersonName(person), 24)}
                    </text>

                    {/* Lifespan */}
                    <text
                      x={16}
                      y={58}
                      fontSize={11}
                      fontWeight={500}
                      fill="var(--gramps-primary)"
                    >
                      {formatLifespan(person)}
                      {person.maidenName ? ` · née ${person.maidenName}` : ''}
                    </text>

                    {/* Occupation / Birthplace */}
                    <text
                      x={16}
                      y={73}
                      fontSize={10.2}
                      fill="var(--gramps-ink-muted)"
                    >
                      {truncateText(subtitle, 29)}
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>
        </div>

        {/* Subtle chart legend */}
        <div
          className="pointer-events-none absolute bottom-3 left-3 flex items-center gap-3 rounded-lg border px-3 py-1.5 text-[11px]"
          style={{
            backgroundColor: 'var(--gramps-surface)',
            borderColor: 'var(--gramps-border)',
            color: 'var(--gramps-ink-muted)',
          }}
        >
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: 'var(--gramps-male)' }} />
            Male
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: 'var(--gramps-female)' }} />
            Female
          </span>
          <span className="inline-flex items-center gap-1">
            <Crosshair className="h-3 w-3" />
            Double-click node to recenter
          </span>
        </div>
      </div>
    </div>
  );
};
