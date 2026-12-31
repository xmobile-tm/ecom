import type { PrismaClient } from '@prisma/client';

type Named = { id: string; name: string };

/** Real rows for made-up people: suggestions reference their users. */
export async function addNamedUsers(prisma: PrismaClient, people: Named[]) {
  await prisma.user.createMany({
    data: people.map(({ id, name }) => ({
      id,
      name,
      email: `${id}@named.test.local`,
      password: 'unused',
    })),
  });
}

export async function removeNamedUsers(prisma: PrismaClient, people: Named[]) {
  await prisma.user.deleteMany({
    where: { id: { in: people.map(({ id }) => id) } },
  });
}
