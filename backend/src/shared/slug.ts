import crypto from 'node:crypto';
import { BadRequestError } from './errors.js';

/**
 * Slugs reservados que NUNCA podem ser atribuídos a um revendedor,
 * protegendo rotas oficiais da aplicação (`nossacidade.site/<slug>`), API e infraestrutura.
 */
export const RESERVED_TENANT_SLUGS = new Set([
  'login',
  'logout',
  'register',
  'cadastro',
  'entrar',
  'sair',
  'master',
  'admin',
  'administrator',
  'partner',
  'painel',
  'revendedor',
  'revendedores',
  'site',
  'home',
  'index',
  'api',
  'v1',
  'webhooks',
  'webhook',
  'downloads',
  'download',
  'assets',
  'files',
  'file',
  'health',
  'metrics',
  'status',
  'auth',
  'oauth',
  'mfa',
  'tv',
  'pix',
  'pix-apk',
  'firevpn',
  'firevpn-apk',
  'apk',
  'b',
  'dl',
  'app',
  'apps',
  'vpn',
  'media',
  'cdn',
  'static',
  'public',
  'www',
  'robots',
  'sitemap',
  'favicon',
  'suporte',
  'support',
  'ajuda',
  'help',
  'termos',
  'privacidade',
  'contato',
  'planos',
  'precos',
  'pricing',
  '404',
  '500',
  'erro',
  'error',
  'not-found',
]);

export function slugifyTenantInput(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 48);
}

export function isReservedTenantSlug(slug: string): boolean {
  return RESERVED_TENANT_SLUGS.has(slug.trim().toLowerCase());
}

/**
 * Valida slug escolhido explicitamente pelo revendedor ou Master.
 * Exige 3..48 caracteres (`a-z`, `0-9`, `-`), sem conflito com rotas reservadas.
 */
export function validateCustomTenantSlug(raw: string): string {
  const normalized = slugifyTenantInput(raw);
  if (normalized.length < 3 || normalized.length > 48) {
    throw new BadRequestError(
      'O slug deve ter entre 3 e 48 caracteres usando apenas letras minúsculas, números e hífen.',
      'INVALID_SLUG',
    );
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(normalized)) {
    throw new BadRequestError(
      'Formato de slug inválido. Use apenas letras minúsculas, números e hífens (ex.: minha-tv).',
      'INVALID_SLUG',
    );
  }
  if (/^\d+$/.test(normalized)) {
    throw new BadRequestError(
      `O endereço '/${normalized}' usa apenas números e é reservado para links rápidos dos clientes. Inclua pelo menos uma letra (ex.: tv-${normalized}).`,
      'NUMERIC_SLUG_RESERVED',
    );
  }
  if (isReservedTenantSlug(normalized)) {
    throw new BadRequestError(
      `O endereço '/${normalized}' é reservado pela plataforma. Escolha outro slug exclusivo para sua revenda.`,
      'RESERVED_SLUG',
    );
  }
  return normalized;
}

/**
 * Gera um slug base seguro para autocadastro (nunca colide com slugs reservados ou códigos numéricos).
 */
export function buildSafeAutoTenantSlug(name: string): string {
  let base = slugifyTenantInput(name);
  if (base.length < 3) {
    base = `revenda-${base || crypto.randomBytes(2).toString('hex')}`;
  }
  if (isReservedTenantSlug(base) || /^\d+$/.test(base)) {
    base = `${base}-tv`;
  }
  return base.slice(0, 44);
}
