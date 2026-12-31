/**
 * Registers every real handler. The engine imports this, so any server that
 * uses the engine has them.
 */
import { registerSuggestionHandler } from '../registry';
import { brandHandlers } from './brand';
import { categoryHandlers } from './category';
import { deletionHandlers } from './deletion';
import { imageHandlers } from './images';
import { priceHandlers } from './price';
import { productHandlers } from './product';

[
  ...productHandlers,
  ...imageHandlers,
  ...priceHandlers,
  ...categoryHandlers,
  ...brandHandlers,
  ...deletionHandlers,
].forEach(registerSuggestionHandler);
