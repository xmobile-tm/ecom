// @vitest-environment jsdom
import SheetGrid from '@/pages/admin/prices/sheet/SheetGrid';
import { act, cleanup, render } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { editor } = vi.hoisted(() => ({
  editor: { props: null as any },
}));

vi.mock('@glideapps/glide-data-grid', async () => {
  const react = await import('react');
  return {
    default: react.forwardRef((props: any, ref) => {
      editor.props = props;
      react.useImperativeHandle(ref, () => ({
        focus: () => {},
        scrollTo: () => {},
        getBounds: (_col: number, row: number) => ({
          x: 0,
          y: 40 + row * 30,
          width: 100,
          height: 30,
        }),
      }));
      return null;
    }),
    CompactSelection: {
      empty: () => ({ length: 0, toArray: (): number[] => [] }),
    },
    GridCellKind: { Text: 'text', Custom: 'custom' },
  };
});

// Columns that are empty on these rows.
const empty = null as null;

const price = (id: string) => ({
  id,
  name: `Item ${id}`,
  price: '1',
  priceInTmt: '20',
  displayPriceTmt: '20',
  salePriceTmt: empty,
  categoryId: empty,
  dollarRateId: empty,
  outOfStockAt: empty,
});

const rowsOf = (...ids: string[]) =>
  ids.map((id, i) => ({ kind: 'price' as const, id, no: i + 1 }));

const baseProps = {
  columns: [
    {
      id: 'name',
      defaultWidth: 100,
      align: 'left',
      money: false,
      readOnly: false,
    },
  ],
  pricesById: new Map(['p0', 'p1', 'p2'].map((id) => [id, price(id)])),
  edits: {},
  rates: [] as never[],
  categoryNames: new Map(),
  labels: { name: 'Name' },
  highlight: [] as never[],
  onInvalid: () => {},
  onPick: () => {},
};

const grid = (props: object) =>
  React.createElement(SheetGrid as any, { ...baseProps, ...props });

afterEach(cleanup);

describe('SheetGrid when the rows change', () => {
  it('drops the selection, which no longer points at the same prices', () => {
    const onChange = vi.fn();
    const view = render(grid({ rows: rowsOf('p1', 'p2'), onChange }));

    act(() => {
      editor.props.onGridSelectionChange({
        columns: { length: 0, toArray: (): number[] => [] },
        rows: { length: 0, toArray: (): number[] => [] },
        current: {
          cell: [0, 0],
          range: { x: 0, y: 0, width: 1, height: 2 },
          rangeStack: [],
        },
      });
    });
    expect(editor.props.gridSelection.current).toBeDefined();

    view.rerender(grid({ rows: rowsOf('p2'), onChange }));

    expect(editor.props.gridSelection.current).toBeUndefined();
  });

  it('keeps the text being typed when a price appears above the row', () => {
    const onChange = vi.fn();
    const view = render(grid({ rows: rowsOf('p1', 'p2'), onChange }));

    act(() => {
      editor.props.onCellActivated([0, 1]);
    });
    const input = view.container.querySelector('input') as HTMLInputElement;
    input.value = 'Typed';

    view.rerender(grid({ rows: rowsOf('p0', 'p1', 'p2'), onChange }));

    expect(input.style.opacity).not.toBe('0');
    expect(input.value).toBe('Typed');
    act(() => {
      input.blur();
    });
    expect(onChange).toHaveBeenCalledWith([
      { id: 'p2', field: 'name', value: 'Typed' },
    ]);
  });
});
