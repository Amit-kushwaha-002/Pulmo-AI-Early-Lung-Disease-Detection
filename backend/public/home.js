//    NAVBAR SCROLL EFFECT

window.addEventListener("scroll", function () {

    let navbar = document.querySelector("header");

    if (window.scrollY > 50) {
        navbar.style.background = "#ffffff";
        navbar.style.boxShadow = "0 2px 10px rgba(0,0,0,0.2)";
    }
    else {
        navbar.style.background = "transparent";
        navbar.style.boxShadow = "none";
    }

});

//toogle 

function toggleMenu() {
  document.getElementById("sideMenu").classList.toggle("active");
}
//    SMOOTH SCROLL

document.querySelectorAll("nav a").forEach(anchor => {

    anchor.addEventListener("click", function l(e) {

        e.preventDefault();

        document.querySelector(this.getAttribute("href")).scrollIntoView({
            behavior: "smooth"
        });

    });

});



//    IMAGE SLIDER

let slideIndex = 0;

function showSlides() {

    let slides = document.querySelectorAll(".slide");

    if (slides.length === 0) return;

    slides.forEach(slide => slide.style.display = "none");

    slideIndex++;

    if (slideIndex > slides.length) {
        slideIndex = 1;
    }

    slides[slideIndex - 1].style.display = "block";

    setTimeout(showSlides, 4000);

}

showSlides();


//    SCROLL REVEAL ANIMATION

window.addEventListener("scroll", function () {

    let elements = document.querySelectorAll(".reveal");

    elements.forEach(function (el) {

        let position = el.getBoundingClientRect().top;

        let screenHeight = window.innerHeight;

        if (position < screenHeight - 100) {
            el.classList.add("active");
        }

    });

});




function Demo() {

   window.scrollTo({
      top: 1200,
      behavior: "smooth"
   });

}





//    BUTTON CLICK ANIMATION

document.querySelectorAll("button").forEach(btn => {

    btn.addEventListener("click", function () {

        btn.style.transform = "scale(0.95)";

        setTimeout(() => {
            btn.style.transform = "scale(1)";
        }, 200);

    });

});

