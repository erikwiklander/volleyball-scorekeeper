import { onValueWritten } from 'firebase-functions/v2/database';
import { defineString } from 'firebase-functions/params';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getDatabase } from 'firebase-admin/database';
import {
  directoryChangeMatters,
  syncGameTeamPages,
  refreshTeamPage,
} from './team-pages.js';
const databaseUrl = defineString('LIVE_DATABASE_URL');
const database = () =>
  getDatabase(
    getApps()[0] ?? initializeApp({ databaseURL: databaseUrl.value() }),
  );
const options = {
  region: 'us-central1',
  memory: '256MiB',
  cpu: 'gcf_gen1',
  concurrency: 1,
  minInstances: 0,
  maxInstances: 1,
  timeoutSeconds: 60,
  retry: true,
};
export const teamPageGame = onValueWritten(
  { ...options, ref: '/matches/{publicId}' },
  async (event) => {
    if (
      !directoryChangeMatters(event.data.before.val(), event.data.after.val())
    )
      return;
    await syncGameTeamPages(database(), event.params.publicId);
  },
);
export const teamPageCreated = onValueWritten(
  { ...options, ref: '/teamPages/{slug}' },
  async (event) => {
    await refreshTeamPage(database(), event.params.slug);
  },
);
