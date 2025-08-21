import playwright from "playwright";
import dotenv from "dotenv";
import path from "path";
import fs from "fs";
import https from "https";

dotenv.config();

const loginPage = "https://app.famly.co/#/login";

const observationsDir = path.join(process.cwd(), "observations");
if (!fs.existsSync(observationsDir)) {
  fs.mkdirSync(observationsDir);
}

const postsDir = path.join(process.cwd(), "posts");
if (!fs.existsSync(postsDir)) {
  fs.mkdirSync(postsDir);
}

async function downloadMedia(url, filename, postDir) {
  const filePath = path.join(postDir, filename);
  // Check if file already exists
  if (fs.existsSync(filePath)) {
    console.log(`Skipping ${filename} - already exists`);
    return;
  }

  console.log(`Attempting to download: ${url}`);

  return new Promise((resolve, reject) => {
    https
      .get(url, (response) => {
        if (response.statusCode !== 200) {
          reject(new Error(`Failed to download media: ${response.statusCode}`));
          return false;
        }

        const fileStream = fs.createWriteStream(filePath);
        response.pipe(fileStream);

        fileStream.on("finish", () => {
          fileStream.close();
          console.log(`Downloaded media: ${filename}`);
          resolve();
        });

        fileStream.on("error", (err) => {
          fs.unlink(filePath, () => reject(err));
        });
      })
      .on("error", (err) => {
        console.error(`Failed to download ${url}:`, err.message);
        reject(err);
      });
  });
}

const createPost = async (post) => {
  const id = post.originatorId.split(":")[1];
  const sender = post.sender.name;
  const body = post.body;
  const date = post.createdDate.split("T")[0];
  const images = post.images;
  const videos = post.videos;

  const postDir = path.join(postsDir, `${date}-${id}`);
  if (!fs.existsSync(postDir)) {
    fs.mkdirSync(postDir);
  }
  fs.writeFileSync(path.join(postDir, `${id}.txt`), `${sender}\n\n${body}`);
  for (const image of images) {
    try {
      // Ensure we have a complete URL by adding https:// if it's missing
      let imageUrl = `${image.prefix}/${image.key}`;
      if (!imageUrl.startsWith("http")) {
        imageUrl = `https://${imageUrl}`;
      }
      await downloadMedia(imageUrl, `${image.imageId}.png`, postDir);
    } catch (error) {
      console.error(
        `Failed to download image ${image.imageId}:`,
        error.message
      );
    }
  }
  for (const video of videos) {
    try {
      if (!video.videoUrl) {
        console.error(`Video ${video.videoId} has no URL`);
        continue;
      }
      await downloadMedia(video.videoUrl, `${video.videoId}.mp4`, postDir);
    } catch (error) {
      console.error(
        `Failed to download video ${video.videoId}:`,
        error.message
      );
    }
  }
};

const createObservation = async (observation) => {
  try {
    const id = observation.id;
    const createdBy = observation.createdBy?.name?.fullName || "Unknown";
    const body = observation.remark?.body || "";
    const nextStep = observation.nextStep?.body || "";
    const date =
      observation.remark?.date ||
      observation.createdDate?.split("T")[0] ||
      "unknown-date";
    const images = observation.images || [];

    const areas = observation.remark?.areas || [];
    let areasText = "";
    for (const area of areas) {
      areasText += `${area.area?.title}: ${
        area.areaRefinementSettings?.assessmentOptionSetting?.label
      }\n${area.note || ""}\n\n`;
    }

    const observationDir = path.join(observationsDir, `${date}-${id}`);
    if (!fs.existsSync(observationDir)) {
      fs.mkdirSync(observationDir);
    }
    fs.writeFileSync(
      path.join(observationDir, `${id}.txt`),
      `${createdBy}\n\n${body}\n\n${nextStep}\n\n${areasText}`
    );

    for (const image of images) {
      try {
        if (!image.secret) {
          console.error(`Image ${image.id} has no secret data`);
          continue;
        }
        await downloadMedia(
          `${image.secret.prefix}/${image.secret.key}/${image.secret.path}?expires=${image.secret.expires}`,
          `${image.id}.png`,
          observationDir
        );
      } catch (error) {
        console.error(`Failed to download image ${image.id}:`, error.message);
      }
    }
  } catch (error) {
    console.error(
      `Failed to create observation ${observation.id}:`,
      error.message
    );
  }
};

(async () => {
  const browser = await playwright.chromium.launch({ headless: false });
  const context = await browser.newContext();
  const page = await context.newPage();

  page.on("response", async (response) => {
    const url = response.url();
    if (url.includes("api/feed/feed")) {
      let res = await response.json();
      //   console.log(res);

      for (const post of res.feedItems) {
        // console.log(post.originatorId);
        let type = post.originatorId.split(":")[0];
        if (type == "Post") {
          console.log("Processing post:", post.originatorId);
          console.log("Images:", post.images?.length || 0);
          console.log("Videos:", post.videos?.length || 0);
          await createPost(post);
        }
      }
    }

    if (url.includes("graphql?ObservationsByIds")) {
      let res = await response.json();
      for (const observation of res.data.childDevelopment.observations
        .results) {
        console.log("Processing observation:", observation.id);
        await createObservation(observation);
      }
    }
  });

  await page.goto(loginPage);
  await page.fill("#email", process.env.EMAIL);
  await page.fill("#password", process.env.PASSWORD);
  await page.click('button[type="submit"]');

  // Wait for login to complete
  await page.waitForTimeout(2000);

  // Auto-scroll function
  const autoScroll = async () => {
    console.log("Starting auto-scroll...");

    while (true) {
      // Scroll to bottom
      //   await page.evaluate(() => {
      //     window.scrollTo(0, document.body.scrollHeight);
      //   });
      await page.keyboard.press("PageDown");
      // Wait for content to load
      await page.waitForTimeout(500);
    }
  };

  // Start auto-scrolling
  await autoScroll();
})();
