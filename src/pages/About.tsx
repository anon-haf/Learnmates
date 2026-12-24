import React from 'react';
import Seo from '../components/Seo';
import { motion } from 'framer-motion';
import { Info, Users, Target, Handshake, Award, Globe, Gift ,Layers, PlayCircle} from 'lucide-react';

const About: React.FC = () => {
  const containerVariants = {
    hidden: { opacity: 0 },
    visible: {
      opacity: 1,
      transition: { staggerChildren: 0.1 }
    }
  };

  const itemVariants = {
    hidden: { y: 20, opacity: 0 },
    visible: {
      y: 0,
      opacity: 1,
      transition: { duration: 0.6 }
    }
  };

  return (
       <div className="min-h-screen bg-gray-50 dark:bg-gray-900 text-gray-900 dark:text-gray-100">
            <Seo
              title="About Learnmates | Free CAIE, CIE & Edexcel IGCSE & A Level Platform"
              description="Learn more about Learnmates, our mission to make free Cambridge (CAIE / CIE) and Pearson Edexcel IGCSE & A Level past papers, topicals, topicwise questions, and revision notes accessible to every student."
              keywords="Learnmates, about, CAIE, CIE, Cambridge, Edexcel, Pearson Edexcel, IGCSE, A Level, AS Level, A2, IAL, past papers, topicals, topicwise, free study resources"
              path="/about"
            />


    <motion.div
      variants={containerVariants}
      initial="hidden"
      animate="visible"
      className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-12"
    >
      {/* Hero Section */}
      <motion.div variants={itemVariants} className="text-center mb-16">
        <div className="w-16 h-16 bg-blue-600 rounded-full flex items-center justify-center mx-auto mb-6">
          <Info className="w-8 h-8 text-white" />
        </div>
        <h1 className="text-3xl sm:text-4xl font-bold text-gray-900 dark:text-white mb-4">
          About Learnmates
        </h1>
        <p className="text-base sm:text-lg text-gray-700 dark:text-gray-300 max-w-2xl mx-auto leading-relaxed">
          Free, curriculum-aligned resources that help students prepare confidently for their IGCSE and A Level exams.
        </p>
      </motion.div>

      {/* Mission Section */}
      <motion.section variants={itemVariants} className="mb-16">
        <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-lg p-10">
          <div className="flex items-center mb-6">
            <Target className="w-8 h-8 text-blue-600 mr-4" />
            <h2 className="text-3xl font-bold text-gray-900 dark:text-white">Our Mission</h2>
          </div>
          <p className="text-lg text-gray-700 dark:text-gray-300 leading-relaxed mb-6">
            We exist to make quality education genuinely accessible. Learnmates brings together comprehensive,
            exam-focused materials in one place — closing the gap between the classroom and the way students
            actually study today.
          </p>
          <div className="grid md:grid-cols-3 gap-6">
            {[
              { icon: <Handshake className="w-6 h-6" />, title: 'Community', desc: 'Students and educators sharing resources.' },
              { icon: <Globe className="w-6 h-6" />, title: 'Open', desc: 'Accessible globally, across devices.' },
              { icon: <Award className="w-6 h-6" />, title: 'Quality', desc: 'Curated, exam-focused materials.' }
            ].map((value, index) => (
              <div key={index} className="text-center p-4 bg-gray-50 dark:bg-gray-700 rounded-xl">
                <div className="w-12 h-12 bg-blue-100 dark:bg-blue-900 rounded-lg flex items-center justify-center mx-auto mb-3">
                  <div className="text-blue-600 dark:text-blue-400">{value.icon}</div>
                </div>
                <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-1">{value.title}</h3>
                <p className="text-gray-600 dark:text-gray-300 text-sm">{value.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </motion.section>

      {/* Story Section */}
      <motion.section variants={itemVariants} className="mb-16">
        <div className="grid lg:grid-cols-2 gap-12 items-center">
          <div>
            <h2 className="text-3xl font-bold text-gray-900 dark:text-white mb-6">Our Story</h2>
            <div className="space-y-4 text-gray-700 dark:text-gray-300 leading-relaxed">
              <p>
                Learnmates was born from a simple belief: students everywhere deserve access to high-quality
                educational resources, whatever their location or circumstances.
              </p>
              <p>
                Founded by students, for students, we understood first-hand the pressure of preparing for
                high-stakes exams like IGCSE and A Levels. So we built a platform that does more than host
                content — it makes studying clearer, more engaging, and easier to manage.
              </p>
            </div>
          </div>
          <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-8">
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-4">What we offer</h3>
            <ul className="space-y-3 text-gray-700 dark:text-gray-300">
              {[
                'IGCSE and A Level study resources',
                'Interactive quizzes and videos',
                'Community-contributed notes and materials',
                'Free access, on any device'
              ].map((item, i) => (
                <li key={i} className="flex items-start gap-3">
                  <span className="mt-2 h-1.5 w-1.5 flex-shrink-0 rounded-full bg-blue-600 dark:bg-blue-400" />
                  {item}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </motion.section>

      {/* Features Section */}
      <motion.section variants={itemVariants} className="mb-0">
        <h2 className="text-3xl font-bold text-center text-gray-900 dark:text-white mb-12">What Makes Us Different</h2>
        <div className="grid md:grid-cols-2 gap-8">
          {[
            {
              title: "Interactive Learning",
              description: "Learn through interactive quizzes and videos built by peers who know exactly what works.",
              icon: <PlayCircle className="w-8 h-8" />, 
              color: "bg-purple-600"
            },
            {
              title: "Modular, Step-by-Step Content",
              description: "Content is broken into clear steps, so complex topics become easy to master at your own pace.",
              icon: <Layers className="w-8 h-8" />, 
              color: "bg-blue-600"
            },
            {
              title: "Community Support",
              description: "Join a community where students teach and learn from one another.",
              icon: <Users className="w-8 h-8" />, 
              color: "bg-emerald-600"
            },
            {
              title: "Completely Free",
              description: "Every resource and feature is free. Quality education should be accessible to everyone.",
              icon: <Gift className="w-8 h-8" />, 
              color: "bg-amber-600"
            }
          ].map((feature, index) => (
            <motion.div
              key={index}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.3 + index * 0.1 }}
              className="bg-white dark:bg-gray-800 rounded-xl shadow-lg p-8 hover:shadow-xl transition-shadow duration-200"
            >
              <div className={`w-16 h-16 ${feature.color} rounded-xl flex items-center justify-center text-white mb-6`}>
                {feature.icon}
              </div>
              <h3 className="text-xl font-bold text-gray-900 dark:text-white mb-4">{feature.title}</h3>
              <p className="text-gray-600 leading-relaxed dark:text-gray-300">{feature.description}</p>
            </motion.div>
          ))}
        </div>
      </motion.section>
    </motion.div>
    </div>
  );
};

export default About;
