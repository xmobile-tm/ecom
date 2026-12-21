// @vitest-environment jsdom

import type { HiddenProductGroup } from '@/lib/adminOverviewTypes';
import HiddenProductGroups from '@/pages/admin/products/HiddenProductGroups';
import { screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';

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
  it('renders the three groups in order with cards linking to the product', () => {
    renderWithProviders(
      createElement(HiddenProductGroups, { groups, locale: 'en' }),
    );
    const ids = ['noPrice', 'noImage', 'outOfStock'];
    ids.forEach((id) =>
      expect(screen.getByTestId(`hidden-group-${id}`)).toBeTruthy(),
    );
    const noPrice = within(screen.getByTestId('hidden-group-noPrice'));
    expect(
      noPrice.getByTestId('hidden-product-card').getAttribute('href'),
    ).toBe('/product/slug-a');
  });

  it('shows an icon instead of a photo, and a note for an empty group', () => {
    renderWithProviders(
      createElement(HiddenProductGroups, { groups, locale: 'en' }),
    );
    const noImage = within(screen.getByTestId('hidden-group-noImage'));
    expect(noImage.getByTestId('hidden-product-card-noimage')).toBeTruthy();
    const oos = within(screen.getByTestId('hidden-group-outOfStock'));
    expect(oos.queryByTestId('hidden-product-card')).toBeNull();
  });
});
