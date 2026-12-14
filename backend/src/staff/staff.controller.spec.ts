import type { AuthUser } from '../auth/auth.types.js';
import { ROLES_KEY } from '../auth/decorators.js';
import { UserRole } from '../auth/roles.js';
import { StaffController } from './staff.controller.js';

/**
 * SCRUM-60. Unit tests for the staff area endpoints: each manager role reaches only its own
 * endpoint, and each endpoint lists only what that role is allowed to do.
 */
const controller = new StaffController();
const roleOf = (method: keyof StaffController) =>
  Reflect.getMetadata(ROLES_KEY, StaffController.prototype[method]) as
    UserRole[] | undefined;
const user = (role: UserRole) => ({ id: 'u1', role }) as AuthUser;

describe('StaffController (SCRUM-60)', () => {
  it.each([
    ['productManager', UserRole.product_manager],
    ['salesManager', UserRole.sales_manager],
    ['supportAgent', UserRole.support_agent],
  ] as const)('opens %s to %s only', (method, role) => {
    expect(roleOf(method)).toEqual([role]);
  });

  it('never opens the same endpoint to two roles', () => {
    const roles = (['productManager', 'salesManager', 'supportAgent'] as const)
      .map(roleOf)
      .flat();
    expect(new Set(roles).size).toBe(roles.length);
    expect(roles).not.toContain(UserRole.customer);
  });

  it('gives the product manager products, stock, deliveries and comment approval', () => {
    const area = controller.productManager(user(UserRole.product_manager));

    expect(area).toMatchObject({
      role: UserRole.product_manager,
      area: 'Product management',
    });
    expect(area.capabilities.join(' ')).toMatch(/stock/);
    expect(area.capabilities.join(' ')).toMatch(/deliveries/);
    expect(area.capabilities.join(' ')).toMatch(/comments/);
    expect(area.capabilities.join(' ')).not.toMatch(/prices|refunds/i);
  });

  it('gives the sales manager prices, invoices, revenue and refunds, but not stock', () => {
    const area = controller.salesManager(user(UserRole.sales_manager));

    expect(area).toMatchObject({
      role: UserRole.sales_manager,
      area: 'Sales management',
    });
    expect(area.capabilities).toContain('View revenue and profit/loss reports');
    expect(area.capabilities).toContain('Evaluate and authorize refunds');
    expect(area.capabilities.join(' ')).not.toMatch(/stock|deliveries/i);
  });

  it('gives the support agent conversations and customer information only', () => {
    const area = controller.supportAgent(user(UserRole.support_agent));

    expect(area).toMatchObject({
      role: UserRole.support_agent,
      area: 'Customer support',
    });
    expect(area.capabilities).toContain('Claim customer conversations');
    expect(area.capabilities.join(' ')).not.toMatch(/prices|stock|refunds/i);
  });
});
