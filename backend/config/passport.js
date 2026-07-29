const passport = require("passport");
const GoogleStrategy = require("passport-google-oauth20").Strategy;

passport.use(
    new GoogleStrategy(
        {
            clientID: process.env.GOOGLE_CLIENT_ID,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET,
            callbackURL: process.env.GOOGLE_CALLBACK_URL,
        },
        async (accessToken, refreshToken, profile, done) => {
            try {
                // On passe uniquement le profil Google à done() —
                // la création/mise à jour en DB se fait dans authGoogle
                // du controller, pas ici, pour garder cette fonction légère.
                return done(null, profile);
            } catch (error) {
                return done(error, null);
            }
        }
    )
);

// serializeUser / deserializeUser ne servent qu'avec session: true.
// Comme tu utilises session: false partout, ces deux fonctions
// ne sont jamais appelées — mais on les garde pour éviter
// un warning Passport au démarrage.
passport.serializeUser((user, done) => {
    done(null, user);
});

passport.deserializeUser((user, done) => {
    done(null, user);
});

module.exports = passport;