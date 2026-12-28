const image=value=>typeof value==='string'&&/^https:\/\//i.test(value)?value:'';
const titleKey=game=>String(game.title||game.id).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');

// The genres the store's front page shows, in this order. Every other one stays in the filters.
const popular=['Action','Adventure','Arcade','Casual','Racing','Fighting','Horror','Indie'];
export const popularGenres=genres=>popular.filter(genre=>genres.includes(genre));

// Scarce genres choose first; editions of the same game and reused artwork do
// not count as distinct choices. Prefer titles primarily classified in a genre.
export function genreArtwork(games,genres){
  const candidates=new Map(genres.map(genre=>[genre,games.filter(game=>game.genres?.includes(genre)&&(image(game.art?.hero||game.hero)||image(game.art?.cover||game.cover)))
    .sort((a,b)=>Number(b.genres?.[0]===genre)-Number(a.genres?.[0]===genre)||(b.recommendations||0)-(a.recommendations||0))]));
  const usedTitles=new Set(),usedImages=new Set(),chosen=new Map();
  for(const genre of [...genres].sort((a,b)=>candidates.get(a).length-candidates.get(b).length)){
    const game=candidates.get(genre).find(game=>!usedTitles.has(titleKey(game))&&
      ![game.art?.hero||game.hero,game.art?.cover||game.cover].filter(Boolean).some(url=>usedImages.has(url)));
    if(!game)continue;
    usedTitles.add(titleKey(game));
    const hero=image(game.art?.hero||game.hero),cover=image(game.art?.cover||game.cover);
    [hero,cover].filter(Boolean).forEach(url=>usedImages.add(url));
    chosen.set(genre,{id:game.id,title:game.title,hero,cover});
  }
  return genres.map(genre=>({genre,game:chosen.get(genre)||null}));
}
