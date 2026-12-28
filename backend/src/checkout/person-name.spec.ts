import { isSameName } from './person-name.js';

describe('isSameName', () => {
  it.each([
    ['Ayşe Yılmaz', 'Ayşe Yılmaz'],
    ['Ayşe Yılmaz', '  ayse   YILMAZ '],
    ['İpek Işık', 'ipek isik'],
  ])('%s is %s', (one, other) => expect(isSameName(one, other)).toBe(true));

  it.each([
    ['Jamie Taylor', 'Ayşe Yılmaz'],
    ['Jamie Taylor', 'Jamie'],
  ])('%s is not %s', (one, other) =>
    expect(isSameName(one, other)).toBe(false),
  );
});
