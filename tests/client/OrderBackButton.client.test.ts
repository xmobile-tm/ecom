// @vitest-environment jsdom

import OrderBackButton from '@/pages/admin/orders/components/OrderBackButton';
import { fireEvent, screen } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

const push = vi.fn();
vi.mock('next/router', () => ({ useRouter: () => ({ push }) }));

describe('OrderBackButton', () => {
  it('goes back to the orders list', () => {
    renderWithProviders(createElement(OrderBackButton));
    fireEvent.click(screen.getByRole('button', { name: /back/i }));
    expect(push).toHaveBeenCalledWith('/admin/orders');
  });
});
