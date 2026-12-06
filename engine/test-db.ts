import { prisma } from "./src/db/client";

async function main() {
  await prisma.$connect();

  const result = await prisma.$queryRaw`SELECT 1`;

  console.log("PostgreSQL connected successfully:", result);
}

main()
  .catch(console.error)
  .finally(async () => {
    await prisma.$disconnect();
  });