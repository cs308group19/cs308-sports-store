import { Transform } from 'class-transformer';
import { IsString, Length, Matches, ValidateIf } from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class OptionalTaxIdDto {
  @ValidateIf((_body, value: unknown) => value !== undefined)
  @Transform(trim)
  @IsString()
  @Length(5, 32)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9 -]*$/, {
    message: 'taxId may only contain letters, digits, spaces and hyphens',
  })
  taxId?: string;
}

export class ProfileDetailsDto extends OptionalTaxIdDto {
  @ValidateIf((_body, value: unknown) => value !== undefined)
  @Transform(trim)
  @IsString()
  @Length(5, 500)
  homeAddress?: string;
}
