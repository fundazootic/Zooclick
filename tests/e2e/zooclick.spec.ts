import { expect, test } from '@playwright/test';
import { mockSupabase } from './mockSupabase';

test.describe('inicio', () => {
  test('muestra la marca y entra automáticamente al escribir el código del evento', async ({ page }) => {
    await mockSupabase(page);
    await page.goto('/');
    await expect(page).toHaveTitle(/ZooClick – La foto más creativa/);
    await expect(page.getByText('Una aventura, una foto, mucha creatividad.').first()).toBeVisible();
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
  test('con el código general se entra a la sala con un toque', async ({ page }) => {
    const srv = await mockSupabase(page, { access: 'general' });
    const photoRequests: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/storage/v1/')) photoRequests.push(r.url());
    });
    await page.goto('/vote/ABC234');
    await expect(page.getByPlaceholder('ZOO-XXXXXX')).toHaveCount(0);
    await page.getByRole('button', { name: '¡Entrar a la sala!' }).click();
    await expect(page.getByText('¿Cómo se juega?')).toBeVisible();
    expect(srv.activated).toBe(true);
    srv.status = 'VOTING';
    const group = page.getByRole('radiogroup', {
      name: '¿Qué tan creativa te parece?',
    });
    await expect(group).toBeVisible({ timeout: 15_000 });
    await group.getByRole('radio', { name: /^2 puntos/ }).click();
    await expect.poll(() => srv.votes.at(-1)?.score).toBe(2);
    // La foto se ve en la pantalla gigante: el celular no descarga imágenes.
    await expect(page.getByText('¡Mira la pantalla gigante!')).toBeVisible();
    expect(photoRequests).toEqual([]);
  });

  test('si no hay conexión al entrar, ofrece reintentar en lugar de quedarse cargando', async ({ page }) => {
    const srv = await mockSupabase(page, { access: 'general', failRpcs: ['get_join_options'] });
    await page.goto('/vote/ABC234');
    await expect(page.getByText('No pudimos conectar con la sala.')).toBeVisible();
    await expect(page.getByPlaceholder('ZOO-XXXXXX')).toHaveCount(0);
    srv.failRpcs = [];
    await page.getByRole('button', { name: 'Reintentar' }).click();
    await page.getByRole('button', { name: '¡Entrar a la sala!' }).click();
    await expect(page.getByText('¿Cómo se juega?')).toBeVisible();
    expect(srv.activated).toBe(true);
  });

  test('si el evento lo pide, escribe su nombre antes de entrar', async ({ page }) => {
    const srv = await mockSupabase(page, { access: 'general', askName: true });
    await page.goto('/vote/ABC234');
    await page.getByRole('button', { name: '¡Entrar a la sala!' }).click();
    expect(srv.activated).toBe(false);
    await page.getByLabel('¿Cómo te llamas?').fill('Ana Pérez');
    await page.getByRole('button', { name: '¡Entrar a la sala!' }).click();
    await expect(page.getByText('¿Cómo se juega?')).toBeVisible();
    expect(srv.joinedName).toBe('Ana Pérez');
  });

  test('rechaza un código inválido con un mensaje claro', async ({ page }) => {
    await mockSupabase(page, { access: 'family_codes' });
    await page.goto('/vote/ABC234');
    await expect(page.getByRole('heading', { name: '¡Únete a la aventura!' })).toBeVisible();
    await page.getByPlaceholder('ZOO-XXXXXX').fill('ZOO-ZZZZZZ');
    await page.getByRole('button', { name: '¡Entrar!' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
  });

  test('activa el código, espera en la sala y califica una fotografía', async ({ page }) => {
    const srv = await mockSupabase(page, { access: 'family_codes' });
    await page.goto('/vote/ABC234');
    await page.getByPlaceholder('ZOO-XXXXXX').fill('zoo-abc234');
    await page.getByRole('button', { name: '¡Entrar!' }).click();
    await expect(page.getByText('¿Cómo se juega?')).toBeVisible();
    expect(srv.activated).toBe(true);

    srv.status = 'VOTING';
    const group = page.getByRole('radiogroup', {
      name: '¿Qué tan creativa te parece?',
    });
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
    const group = page.getByRole('radiogroup', {
      name: '¿Qué tan creativa te parece?',
    });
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
  test('avisa cuando se publicó una versión nueva de la app', async ({ page }) => {
    await mockSupabase(page);
    await page.route('**/version.json*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"build":"otra-version"}' }));
    await page.goto('/screen/ABC234');
    await expect(page.getByRole('button', { name: 'Versión nueva: actualizar' })).toBeVisible({ timeout: 15_000 });
  });

  test('sin versión nueva no muestra el aviso', async ({ page }) => {
    await mockSupabase(page);
    await page.goto('/screen/ABC234');
    await expect(page.getByTestId('event-code')).toHaveText('ABC234');
    await page.waitForTimeout(1500);
    await expect(page.getByRole('button', { name: 'Versión nueva: actualizar' })).toHaveCount(0);
  });

  test('con el código general indica entrar con un toque', async ({ page }) => {
    await mockSupabase(page, { access: 'general' });
    await page.goto('/screen/ABC234');
    await expect(page.getByText('2. Pulsa «¡Entrar a la sala!».')).toBeVisible();
    await expect(page.getByText('personas en la sala')).toBeVisible();
  });

  test('sala de espera con QR y ceremonia de premiación', async ({ page }) => {
    const srv = await mockSupabase(page);
    await page.goto('/screen/ABC234');
    await expect(page.getByAltText(/QR/i).first()).toBeVisible();
    await expect(page.getByTestId('event-code')).toHaveText('ABC234');
    await expect(page.getByText('Pulsa «Participar en la demostración»')).toBeVisible();
    srv.status = 'AWARDS';
    // TOP 4: el paso 1 revela el cuarto lugar y el paso 2 el tercero.
    srv.awardsStep = 1;
    await expect(page.getByText('CUARTO LUGAR')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('FOTO-004').first()).toBeVisible();
    srv.awardsStep = 2;
    await expect(page.getByText('TERCER LUGAR')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('FOTO-003').first()).toBeVisible();
  });
});
