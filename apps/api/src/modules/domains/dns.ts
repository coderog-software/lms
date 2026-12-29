import { Resolver } from 'node:dns/promises';
import { Injectable } from '@nestjs/common';

/** Asks the DNS. Tests put something else in its place. */
@Injectable()
export class Dns {
  private readonly resolver = new Resolver({ timeout: 3_000, tries: 2 });

  /** The texts of a name. Empty when there are none, or the DNS does not answer. */
  async texts(name: string): Promise<string[]> {
    const records = await this.resolver.resolveTxt(name).catch(() => []);
    return records.map((parts) => parts.join(''));
  }

  async addresses(name: string): Promise<string[]> {
    const found = await Promise.all([
      this.resolver.resolve4(name).catch(() => []),
      this.resolver.resolve6(name).catch(() => []),
    ]);
    return found.flat();
  }
}
