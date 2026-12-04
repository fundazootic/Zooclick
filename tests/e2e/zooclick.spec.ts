import { expect, test } from '@playwright/test';
import { mockSupabase } from './mockSupabase';

test.describe('inicio', () => {
  test('muestra la marca y entra automáticamente al escribir el código del evento', async ({ page }) => {
    await mockSupabase(page);
    await page.goto('/');
    await expect(page).toHaveTitle(/ZooClick – La foto más divertida/);
    await expect(page.getByText('Una aventura, una foto, muchas risas.').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ir a votar' })).toBeDisabled();
    await page.getByLabel('Código del evento').fill('abc23');
    await expect(page).toHaveURL(/\/$/);
    await page.getByLabel('Código del evento').fill('abc234');
    await expect(page).toHaveURL(/\/vote\/ABC234$/);
    await expect(page.getByRole('heading', { name: '¡Únete a la aventura!' })).toBeVisible();
  });

  test('ruta inexistente muestra página amigable', async ({ page }) => {
    await page.goto('/no-existe');
    await expect(page.getByRole('heading', { name: /Este camino no existe/ })).toBeVisible();
  });
});

test.describe('votación desde el celular', () => {
  test('rechaza un código inválido con un mensaje claro', async ({ page }) => {
    await mockSupabase(page);
    await page.goto('/vote/ABC234');
    await expect(page.getByRole('heading', { name: '¡Únete a la aventura!' })).toBeVisible();
    await page.getByPlaceholder('ZOO-XXXXXX').fill('ZOO-ZZZZZZ');
    await page.getByRole('button', { name: '¡Entrar!' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
  });

  test('activa el código, espera en la sala y califica una fotografía', async ({ page }) => {
    const srv = await mockSupabase(page);
    await page.goto('/vote/ABC234');
    await page.getByPlaceholder('ZOO-XXXXXX').fill('zoo-abc234');
    await page.getByRole('button', { name: '¡Entrar!' }).click();
    await expect(page.getByText('¿Cómo se juega?')).toBeVisible();
    expect(srv.activated).toBe(true);

    srv.status = 'VOTING';
    const group = page.getByRole('radiogroup', { name: '¿Qué tan graciosa te parece?' });
    await expect(group).toBeVisible({ timeout: 15_000 });
    await group.getByRole('radio', { name: /^5 puntos/ }).click();
    await expect(group.getByRole('radio', { name: /^5 puntos/ })).toHaveAttribute('aria-checked', 'true');
    // Cambiar el voto antes del cierre: cuenta la última selección.
    await group.getByRole('radio', { name: /^3 puntos/ }).click();
    await expect(group.getByRole('radio', { name: /^3 puntos/ })).toHaveAttribute('aria-checked', 'true');
    await expect.poll(() => srv.votes.at(-1)?.score).toBe(3);
  });

  test('en una demostración se participa sin código con un toque', async ({ page }) => {
    const srv = await mockSupabase(page);
    await page.goto('/vote/ABC234');
    await page.getByRole('button', { name: 'Participar en la demostración' }).click();
    await expect(page.getByText('¿Cómo se juega?')).toBeVisible();
    expect(srv.activated).toBe(true);
    srv.status = 'VOTING';
    const group = page.getByRole('radiogroup', { name: '¿Qué tan graciosa te parece?' });
    await expect(group).toBeVisible({ timeout: 15_000 });
    await group.getByRole('radio', { name: /^4 puntos/ }).click();
    await expect.poll(() => srv.votes.at(-1)?.score).toBe(4);
  });

  test('evento inexistente', async ({ page }) => {
    await mockSupabase(page);
    await page.goto('/vote/ZZZ999');
    await expect(page.getByText(/no existe|no encontr/i).first()).toBeVisible();
  });
});

test.describe('pantalla gigante', () => {
  test('sala de espera con QR y ceremonia de premiación', async ({ page }) => {
    const srv = await mockSupabase(page);
    await page.goto('/screen/ABC234');
    await expect(page.getByAltText(/QR/i).first()).toBeVisible();
    await expect(page.getByTestId('event-code')).toHaveText('ABC234');
    srv.status = 'AWARDS';
    srv.awardsStep = 1;
    await expect(page.getByText('FOTO-003').first()).toBeVisible({ timeout: 15_000 });
  });
});
