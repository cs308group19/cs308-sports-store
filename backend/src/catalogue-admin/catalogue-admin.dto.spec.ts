import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  ChangeStockDto,
  CreateCategoryDto,
  CreateProductDto,
} from './catalogue-admin.dto.js';

async function check<T extends object>(cls: new () => T, data: object) {
  const instance = plainToInstance(cls, data);
  const errors = await validate(instance, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { instance, fields: errors.map((error) => error.property) };
}

const validProduct = {
  sku: 'RLY-P-0009',
  name: 'Trail Runner',
  model: 'TR-25',
  serialNumber: 'R-90872',
  description: 'Grippy outsole for wet trails.',
  categoryId: '3',
  stock: 12,
  price: 129.9,
  warrantyStatus: 'active',
  distributor: 'Rally Sports',
};

describe('CreateProductDto (SCRUM-36)', () => {
  it('accepts every required property without a cost', async () => {
    await expect(check(CreateProductDto, validProduct)).resolves.toMatchObject({
      fields: [],
    });
  });

  it('accepts an optional cost and a numeric category id', async () => {
    const { instance, fields } = await check(CreateProductDto, {
      ...validProduct,
      categoryId: 3,
      cost: 64.95,
    });
    expect(fields).toEqual([]);
    expect(instance.categoryId).toBe('3');
    expect(instance.cost).toBe(64.95);
  });

  it('accepts a price of 0.01 with an explicit zero cost', async () => {
    const { instance, fields } = await check(CreateProductDto, {
      ...validProduct,
      price: 0.01,
      cost: 0,
    });
    expect(fields).toEqual([]);
    expect(instance).toMatchObject({ price: 0.01, cost: 0 });
  });

  it.each([
    'sku',
    'name',
    'model',
    'serialNumber',
    'description',
    'categoryId',
    'stock',
    'price',
    'warrantyStatus',
    'distributor',
  ])('requires %s', async (field) => {
    const body: Record<string, unknown> = { ...validProduct };
    delete body[field];
    expect((await check(CreateProductDto, body)).fields).toContain(field);
  });

  it('rejects text that is only spaces', async () => {
    const { fields } = await check(CreateProductDto, {
      ...validProduct,
      name: '   ',
    });
    expect(fields).toEqual(['name']);
  });

  it.each([
    ['price', 0],
    ['price', -1],
    ['price', 10.999],
    ['price', 1e-7],
    ['price', '12'],
    ['cost', -0.01],
    ['cost', 1.234],
    ['cost', 1e-7],
    ['stock', -1],
    ['stock', 1.5],
    ['warrantyStatus', 'forever'],
    ['categoryId', 'running'],
    ['categoryId', 9_007_199_254_740_992],
    ['imageUrl', 'javascript:alert(1)'],
    ['imageUrl', '//example.invalid/ball.webp'],
    ['imageUrl', 'https://?broken'],
  ])('rejects %s = %j', async (field, value) => {
    const { fields } = await check(CreateProductDto, {
      ...validProduct,
      [field]: value,
    });
    expect(fields).toContain(field);
  });

  it('treats an empty optional field as not given', async () => {
    const { instance, fields } = await check(CreateProductDto, {
      ...validProduct,
      warrantyTerm: '  ',
      imageUrl: '',
    });
    expect(fields).toEqual([]);
    expect(instance.warrantyTerm).toBeUndefined();
    expect(instance.imageUrl).toBeUndefined();
  });

  it('rejects fields the form does not have', async () => {
    const { fields } = await check(CreateProductDto, {
      ...validProduct,
      popularity: 99,
    });
    expect(fields).toContain('popularity');
  });
});

describe('ChangeStockDto (SCRUM-37)', () => {
  it.each([5, -3, 1_000_000, -1_000_000])('accepts a change of %s', async (change) => {
    expect((await check(ChangeStockDto, { change })).fields).toEqual([]);
  });

  it.each([0, 1.5, '3', null, 1_000_001])('rejects a change of %j', async (change) => {
    expect((await check(ChangeStockDto, { change })).fields).toEqual(['change']);
  });
});

describe('CreateCategoryDto (SCRUM-36)', () => {
  it('trims the name and drops an empty description', async () => {
    const { instance, fields } = await check(CreateCategoryDto, {
      name: '  Tennis ',
      description: ' ',
    });
    expect(fields).toEqual([]);
    expect(instance.name).toBe('Tennis');
    expect(instance.description).toBeUndefined();
  });

  it('requires a name', async () => {
    expect((await check(CreateCategoryDto, { name: '  ' })).fields).toEqual([
      'name',
    ]);
  });
});
