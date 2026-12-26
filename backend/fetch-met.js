const fs = require('fs');

// Daftar ID karya seni terkenal (Open Access / ada gambarnya) di The Met
const MET_IDS = [
  436532, // Vincent van Gogh - Self-Portrait with a Straw Hat
  436535, // Vincent van Gogh - Wheat Field with Cypresses
  437133, // Vincent van Gogh - Irises
  436121, // Edgar Degas - The Dance Class
  436838, // Claude Monet - Bridge over a Pond of Water Lilies
  437329, // Rembrandt - Aristotle with a Bust of Homer
  436528, // Vincent van Gogh - Olive Trees
  437879, // Johannes Vermeer - Young Woman with a Water Pitcher
  436947, // Édouard Manet - Boating
  437419  // Auguste Renoir - Madame Georges Charpentier and Her Children
];

async function buildArtworksJson() {
  const artworks = [];

  for (const id of MET_IDS) {
    try {
      const res = await fetch(`https://collectionapi.metmuseum.org/public/collection/v1/objects/${id}`);
      const d = await res.json();

      if (d.primaryImageSmall) {
        artworks.push({
          id: `met-${d.objectID}`,
          title: d.title || 'Tanpa Judul',
          artist: d.artistDisplayName || 'Anonim',
          year: d.objectDate || '-',
          medium: d.medium || '-',
          department: d.department || 'Seni Rupa',
          imageUrl: d.primaryImageSmall,
          desc: `${d.title} karya ${d.artistDisplayName || 'Anonim'} (${d.objectDate || '-'}). Media: ${d.medium || '-'}. Sumber: The Metropolitan Museum of Art (Open Access).`
        });
        console.log(`✅ Berhasil ambil: ${d.title}`);
      }
    } catch (err) {
      console.log(`❌ Gagal ambil ID ${id}`);
    }
  }

  fs.writeFileSync('artworks.json', JSON.stringify(artworks, null, 2));
  console.log(`\n🎉 Selesai! ${artworks.length} karya seni tersimpan di artworks.json`);
}

buildArtworksJson();