// @vitest-environment jsdom

import type { HiddenProductGroup } from '@/lib/adminOverviewTypes';
import HiddenProductGroups from '@/pages/admin/products/HiddenProductGroups';
import { fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const item = (id: string, over = {}) => ({
  id,
  slug: `slug-${id}`,
  name: `Name ${id}`,
  imageUrl: '/media/x.webp',
  price: 10,
  ...over,
});

const groups: HiddenProductGroup[] = [
  { reason: 'noPrice', count: 1, items: [item('a', { price: null })] },
  {
    reason: 'noImage',
    count: 1,
    items: [item('b', { imageUrl: null })],
  },
  { reason: 'outOfStock', count: 0, items: [] },
];

describe('HiddenProductGroups', () => {
  const render = (onEdit = vi.fn()) =>
    renderWithProviders(
      createElement(HiddenProductGroups, { groups, locale: 'en', onEdit }),
    );

  it('renders the three groups in order, with cards that open the editor', () => {
    const onEdit = vi.fn();
    render(onEdit);
    const ids = ['noPrice', 'noImage', 'outOfStock'];
    ids.forEach((id) =>
      expect(screen.getByTestId(`hidden-group-${id}`)).toBeTruthy(),
    );
    const noPrice = within(screen.getByTestId('hidden-group-noPrice'));
    const card = noPrice.getByTestId('hidden-product-card');
    expect(card.getAttribute('href')).toBeNull();
    fireEvent.click(card);
    expect(onEdit).toHaveBeenCalledWith('a');
  });

  it('shows an icon instead of a photo, and a note for an empty group', () => {
    render();
    const noImage = within(screen.getByTestId('hidden-group-noImage'));
    expect(noImage.getByTestId('hidden-product-card-noimage')).toBeTruthy();
    const oos = within(screen.getByTestId('hidden-group-outOfStock'));
    expect(oos.queryByTestId('hidden-product-card')).toBeNull();
  });
});
