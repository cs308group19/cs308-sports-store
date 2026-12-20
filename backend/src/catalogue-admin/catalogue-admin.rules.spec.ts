import { minimumStockFor, slugFromCategoryName } from './catalogue-admin.rules.js';

describe('slugFromCategoryName (SCRUM-36)', () => {
  it.each([
    ['Running', 'running'],
    ['  Gym   Gear ', 'gym-gear'],
    ['Gym & Fitness', 'gym-fitness'],
    ['Outdoor/Trail', 'outdoor-trail'],
    ['Koşu Ayakkabısı', 'kosu-ayakkabisi'],
    ['Café', 'cafe'],
    ['5-a-side', '5-a-side'],
  ])('turns %j into %j', (name, slug) => {
    expect(slugFromCategoryName(name)).toBe(slug);
  });

  it('returns null when only symbols are left', () => {
    expect(slugFromCategoryName('& / !')).toBeNull();
  });
});

describe('minimumStockFor (SCRUM-37)', () => {
  it('needs nothing to add stock', () => {
    expect(minimumStockFor(5)).toBe(0);
  });

  it('needs at least as much as is taken away', () => {
    expect(minimumStockFor(-3)).toBe(3);
  });
});
