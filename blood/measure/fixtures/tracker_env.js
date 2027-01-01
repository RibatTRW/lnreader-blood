// LNReader makes its challenge for MyAnimeList at random as it starts; here it is always the same.
Math.random = () => 0.5;

module.exports = {
  ANILIST_CLIENT_ID: '12345',
  MYANIMELIST_CLIENT_ID: 'made-up-client',
};
