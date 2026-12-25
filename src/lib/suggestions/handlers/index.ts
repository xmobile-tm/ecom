/**
 * Registers every real handler. The engine imports this, so any server that
 * uses the engine has them.
 */
import { registerSuggestionHandler } from '../registry';
import { brandHandlers } from './brand';
import { categoryHandlers } from './category';
import { priceHandlers } from './price';
import { productHandlers } from './product';

[
  ...productHandlers,
  ...priceHandlers,
  ...categoryHandlers,
  ...brandHandlers,
].forEach(registerSuggestionHandler);
