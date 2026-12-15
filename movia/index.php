<?php
/**
 * Movia — Home. Content loads progressively in the browser so the page shell
 * and skeletons appear immediately while the Cloudflare scraper responds.
 */
require_once __DIR__ . '/includes/functions.php';

$page = isset($_GET['page']) ? max(1, (int)$_GET['page']) : 1;
$pageTitle = $page > 1 ? 'Home — Page ' . $page : SITE_NAME;
$activeNav = 'home';
require __DIR__ . '/includes/header.php';
?>

<div class="home-native-ad container" aria-label="Advertisement">
  <div id="container-304b4a1c892cabd6be0fa50bc5c2007d"></div>
</div>

<section class="container home-content section-pad" aria-live="polite">
  <div class="home-feature" id="homeFeature"></div>
  <div class="section-head">
    <div>
      <p class="page-eyebrow mb-2">THE MOVIA COLLECTION</p>
      <h1><i class="bi bi-lightning-charge-fill text-accent"></i> Latest Movies &amp; Series</h1>
    </div>
    <a class="btn btn-outline-light btn-sm" href="explore.php?path=<?= urlencode('/movies/') ?>">
      Explore all <i class="bi bi-arrow-right ms-1"></i>
    </a>
  </div>

  <div id="homeLoadingGrid" class="home-loading-grid" aria-label="Loading titles">
    <?= render_skeleton(8) ?>
  </div>
  <div id="homeGridHost" data-page="<?= $page ?>" hidden></div>
  <div id="homeError" hidden></div>
  <div class="text-center mt-4" id="homeLoadMore" hidden>
    <button class="btn btn-accent btn-lg" type="button" id="homeLoadMoreBtn">
      <i class="bi bi-plus-circle me-1"></i> Load more
    </button>
  </div>
  <div id="homePagination" class="mt-4"></div>
</section>

<?php require __DIR__ . '/includes/footer.php'; ?>
