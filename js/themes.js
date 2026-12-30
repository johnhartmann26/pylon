// Themed puzzles: one famous player who fits all seven prompts, in the order they are asked. They run
// from broad to telling, so the name dawns on you. Prompt ids are resolved by themeSpecs in engine.js.
// The first theme is puzzle No. 16 (December 30, 2026); each Sunday from No. 20 (January 3) takes the next.
// Only append: editing a theme that has run changes a puzzle people have played.
(function (root) {
  const THEMES = [
    ["Tom Brady", "last-b decade-2010-Q longevity named-thomas college-michigan team-TB team-NE"],
    ["Terrell Owens", "last-o decade-2000-W team-CIN team-BUF pair-DAL-PHI teampos-SF-W teampos-PHI-W"],
    ["Patrick Mahomes", "last-m onefranchise decade-2020-Q named-patrick college-texas-tech team-KC teampos-KC-Q"],
    ["Emmitt Smith", "last-s occupations decade-1990-R team-ARI college-florida pair-ARI-DAL teampos-DAL-R"],
    ["Brett Favre", "last-f letter-v team-ATL decade-1990-Q named-brett pair-MIN-NYJ teampos-GB-Q"],
    ["Christian McCaffrey", "mc decade-2020-R college-stanford named-christian team-CAR teampos-SF-R pair-CAR-SF"],
    ["Jerry Rice", "last-r longevity named-gerald decade-1990-W teampos-SEA-W teampos-LV-W teampos-SF-W"],
    ["Rob Gronkowski", "last-g named-robert decade-2010-T college-arizona team-TB teampos-NE-T pair-NE-TB"],
    ["Drew Brees", "last-b decade-2000-Q named-andrew college-purdue team-LAC teampos-NO-Q pair-LAC-NO"],
    ["Randy Moss", "last-m decade-2000-W team-LV pair-SF-TEN named-randall teampos-NE-W teampos-MIN-W"],
    ["Josh Allen", "last-a decade-2010-Q decade-2020-Q named-joshua college-wyoming team-BUF teampos-BUF-Q"],
    ["Calvin Johnson", "letter-v last-j presidents decade-2010-W college-georgia-tech named-calvin teampos-DET-W"],
    ["Tony Gonzalez", "last-g letter-z named-anthony decade-2000-T team-ATL teampos-KC-T pair-ATL-KC"],
    ["Jerome Bettis", "last-b decade-1990-R college-notre-dame named-jerome team-LAR team-PIT teampos-PIT-R"],
    ["Aaron Rodgers", "last-r longevity team-NYJ named-aaron college-california pair-GB-PIT teampos-GB-Q"],
    ["Brian Urlacher", "last-u named-brian decade-2000-L decade-2010-L college-new-mexico team-CHI teampos-CHI-L"],
    ["Saquon Barkley", "letter-q decade-2020-R team-PHI college-penn-state teampos-NYG-R teampos-PHI-R pair-NYG-PHI"],
    ["Russell Wilson", "last-w presidents teampos-PIT-Q college-wisconsin pair-DEN-NYG team-SEA teampos-SEA-Q"],
    ["Deion Sanders", "last-s decade-1990-B teampos-WAS-B team-ATL college-florida-state pair-DAL-SF teampos-DAL-B"],
    ["Cam Newton", "last-n team-NE team-CAR named-cameron college-auburn teampos-CAR-Q pair-CAR-NE"],
    ["Adrian Peterson", "last-p team-ARI team-WAS decade-2010-R college-oklahoma named-adrian teampos-MIN-R"],
    ["Peyton Manning", "last-m longevity decade-2000-Q college-tennessee team-DEN teampos-IND-Q pair-DEN-IND"],
    ["Lamar Jackson", "last-j presidents decade-2010-Q decade-2020-Q college-louisville team-BAL teampos-BAL-Q"],
    ["Derrick Henry", "last-h decade-2020-R teampos-BAL-R college-alabama named-derrick team-TEN pair-BAL-TEN"],
    ["Mike Vick", "last-v named-michael team-NYJ college-virginia-tech teampos-PHI-Q pair-PHI-PIT teampos-ATL-Q"],
    ["Marshawn Lynch", "last-l decade-2010-R team-LV team-BUF college-california pair-BUF-SEA teampos-SEA-R"],
    ["J.J. Watt", "last-w college-wisconsin decade-2010-D decade-2020-D team-ARI teampos-HOU-D pair-ARI-HOU"],
    ["Antonio Brown", "last-b colors decade-2010-W team-NE named-antonio pair-PIT-TB teampos-PIT-W"],
    ["Travis Kelce", "last-k letter-v decade-2020-T college-cincinnati named-travis team-KC teampos-KC-T"],
    ["Ben Roethlisberger", "last-r decade-2000-Q decade-2020-Q named-benjamin long team-PIT teampos-PIT-Q"],
  ].map(([player, prompts]) => ({ player, prompts: prompts.split(" ") }));

  if (typeof module === "object" && module.exports) module.exports = THEMES;
  else root.DeepBall = Object.assign(root.DeepBall || {}, { THEMES });
})(this);
