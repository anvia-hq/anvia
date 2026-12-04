import type { CSSProperties } from "react";

export type UIChartSeries = {
  label: string;
  values: readonly number[];
};

export type UIChartProps = {
  kind: "line" | "bar";
  title: string;
  labels?: readonly string[] | undefined;
  series: readonly UIChartSeries[];
  className?: string | undefined;
  style?: CSSProperties | undefined;
};

const SERIES_COLORS = [
  "var(--anvia-chart-1, #2563eb)",
  "var(--anvia-chart-2, #16a34a)",
  "var(--anvia-chart-3, #d97706)",
  "var(--anvia-chart-4, #9333ea)",
  "var(--anvia-chart-5, #e11d48)",
] as const;

const SVG_WIDTH = 480;
const SVG_HEIGHT = 200;
const PADDING_LEFT = 36;
const PADDING_RIGHT = 16;
const PADDING_TOP = 16;
const PADDING_BOTTOM = 28;

function seriesColor(index: number): string {
  return SERIES_COLORS[index % SERIES_COLORS.length] ?? "#2563eb";
}

function chartBounds(series: readonly UIChartSeries[]): { min: number; max: number } {
  let min = 0;
  let max = 0;
  let hasValue = false;

  for (const entry of series) {
    for (const value of entry.values) {
      if (!Number.isFinite(value)) continue;

      if (!hasValue) {
        min = Math.min(0, value);
        max = Math.max(0, value);
        hasValue = true;
      } else {
        if (value < min) min = value;

        if (value > max) max = value;
      }
    }
  }

  if (!hasValue || min === max) {
    return { min: 0, max: max === 0 ? 1 : max };
  }

  return { min, max };
}

/** Pure presentational SVG chart for line and bar series. */
export function UIChart({ kind, title, labels, series, className, style }: UIChartProps) {
  const pointCount = Math.max(
    labels?.length ?? 0,
    ...series.map((entry) => entry.values.length),
    0,
  );
  const { min, max } = chartBounds(series);
  const plotWidth = SVG_WIDTH - PADDING_LEFT - PADDING_RIGHT;
  const plotHeight = SVG_HEIGHT - PADDING_TOP - PADDING_BOTTOM;
  const range = max - min || 1;
  const baselineY = PADDING_TOP + ((max - 0) / range) * plotHeight;
  const clampedBaselineY = Math.min(PADDING_TOP + plotHeight, Math.max(PADDING_TOP, baselineY));

  const valueToY = (value: number): number => PADDING_TOP + ((max - value) / range) * plotHeight;

  const xForIndex = (index: number): number => {
    if (pointCount <= 1) return PADDING_LEFT + plotWidth / 2;

    return PADDING_LEFT + (index / (pointCount - 1)) * plotWidth;
  };

  const categoryWidth = pointCount > 0 ? plotWidth / pointCount : plotWidth;
  const seriesCount = Math.max(series.length, 1);

  return (
    <figure className={className} data-kind={kind} data-ui-component="chart" style={style}>
      <figcaption data-ui-slot="title">{title}</figcaption>
      <svg
        aria-label={title}
        height="100%"
        role="img"
        viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
        width="100%"
      >
        <line
          stroke="currentColor"
          strokeOpacity={0.2}
          strokeWidth={1}
          x1={PADDING_LEFT}
          x2={SVG_WIDTH - PADDING_RIGHT}
          y1={clampedBaselineY}
          y2={clampedBaselineY}
        />
        {kind === "bar" && pointCount > 0
          ? series.map((entry, seriesIndex) => {
              const groupWidth = categoryWidth * 0.72;
              const barWidth = Math.max(2, groupWidth / seriesCount - 2);
              const color = seriesColor(seriesIndex);

              return entry.values.map((value, pointIndex) => {
                if (!Number.isFinite(value)) return null;

                const y = valueToY(value);
                const top = Math.min(y, clampedBaselineY);
                const height = Math.max(1, Math.abs(clampedBaselineY - y));
                const groupLeft =
                  PADDING_LEFT + pointIndex * categoryWidth + (categoryWidth - groupWidth) / 2;
                const x = groupLeft + seriesIndex * (groupWidth / seriesCount);

                return (
                  <rect
                    data-series={entry.label}
                    fill={color}
                    height={height}
                    key={`${entry.label}-${seriesIndex}-${pointIndex}`}
                    rx={2}
                    width={barWidth}
                    x={x}
                    y={top}
                  />
                );
              });
            })
          : null}
        {kind === "line" && pointCount > 0
          ? series.map((entry, seriesIndex) => {
              const color = seriesColor(seriesIndex);
              const points = entry.values
                .map((value, pointIndex) =>
                  Number.isFinite(value)
                    ? `${xForIndex(pointIndex).toFixed(1)},${valueToY(value).toFixed(1)}`
                    : null,
                )
                .filter((point): point is string => point !== null);

              if (points.length === 0) return null;

              return (
                <g data-series={entry.label} key={`${entry.label}-${seriesIndex}`}>
                  {points.length > 1 ? (
                    <polyline
                      fill="none"
                      points={points.join(" ")}
                      stroke={color}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                    />
                  ) : null}
                  {entry.values.map((value, pointIndex) =>
                    Number.isFinite(value) ? (
                      <circle
                        cx={xForIndex(pointIndex)}
                        cy={valueToY(value)}
                        fill={color}
                        key={`${entry.label}-${seriesIndex}-${pointIndex}`}
                        r={3}
                      />
                    ) : null,
                  )}
                </g>
              );
            })
          : null}
        {labels?.map((label, index) => {
          const x =
            kind === "bar"
              ? PADDING_LEFT + index * categoryWidth + categoryWidth / 2
              : xForIndex(index);
          return (
            <text
              fill="currentColor"
              fillOpacity={0.7}
              fontSize={10}
              key={`${label}-${index}`}
              textAnchor="middle"
              x={x}
              y={SVG_HEIGHT - 8}
            >
              {label}
            </text>
          );
        })}
      </svg>
      {series.length > 0 ? (
        <ul data-ui-slot="legend">
          {series.map((entry, index) => (
            <li data-ui-slot="legend-item" key={`${entry.label}-${index}`}>
              <span
                aria-hidden="true"
                data-ui-slot="legend-swatch"
                style={{ backgroundColor: seriesColor(index) }}
              />
              <span>{entry.label}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </figure>
  );
}
