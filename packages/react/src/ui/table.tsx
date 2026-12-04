import type { CSSProperties } from "react";

export type UITableColumn = {
  key: string;
  label: string;
};

export type UITableCellValue = string | number | boolean | null | undefined;

export type UITableProps = {
  title?: string | undefined;
  columns: readonly UITableColumn[];
  rows: readonly Record<string, UITableCellValue>[];
  className?: string | undefined;
  style?: CSSProperties | undefined;
};

function formatCell(value: UITableCellValue): string {
  if (value === null || value === undefined) return "—";

  return String(value);
}

/** Pure presentational table component for structured tool data. */
export function UITable({ title, columns, rows, className, style }: UITableProps) {
  return (
    <div className={className} data-ui-component="table" style={style}>
      <table>
        {title !== undefined ? <caption>{title}</caption> : null}
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} scope="col">
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={Math.max(columns.length, 1)}>No rows</td>
            </tr>
          ) : (
            rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {columns.map((column) => (
                  <td key={column.key}>
                    {formatCell(Object.hasOwn(row, column.key) ? row[column.key] : undefined)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
