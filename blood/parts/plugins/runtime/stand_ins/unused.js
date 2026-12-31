// LNReader's fetch.ts is bundled for `fetchProto` alone. These are what its other functions import.
import { host } from '../host.js';

export const getUserAgent = () => host.agent();
export const isChallengeResponse = async () => false;
export const noteSiteCheckDidNotHelp = () => {};
export const requestChallengeVerification = async () => false;
export default {};
