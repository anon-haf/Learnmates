import React from 'react';
import { motion } from 'framer-motion';
import { Coffee, HandHeart, Server, LibraryBig, Code } from 'lucide-react';
import { Link } from 'react-router-dom';
import Seo from '../components/Seo';

const Donate: React.FC = () => {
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
        title="Donate & Support Free IGCSE & A Level Resources | Learnmates"
        description="Help keep Learnmates free for every student worldwide. Your donation supports hosting, past papers, topical & topicwise question banks, notes, and platform improvements for CAIE, CIE & Edexcel."
        keywords="Learnmates, donate, support, free education, IGCSE, A Level, CAIE, CIE, Cambridge, Edexcel, past papers, topicals, notes"
        path="/donate"
      />
    
    <motion.div
      variants={containerVariants}
      initial="hidden"
      animate="visible"
      className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-12"
    >
      
      {/* Hero Section */}
      <motion.div variants={itemVariants} className="text-center mb-16">
        <div className="w-20 h-20 bg-orange-500 rounded-full flex items-center justify-center mx-auto mb-6">
          <HandHeart className="w-10 h-10 text-white" />
        </div>
        <h1 className="text-4xl sm:text-5xl font-bold text-gray-900 dark:text-white mb-4">
          Support <span className="text-orange-600 dark:text-orange-400">Learnmates</span>
        </h1>
        <p className="text-lg text-gray-700 dark:text-gray-300 max-w-2xl mx-auto leading-relaxed">
          Learnmates is free to use and always will be. Your support keeps it that way — covering hosting, content, and ongoing improvements.
        </p>
      </motion.div>

      {/* Why We Need Support */}
      <motion.section variants={itemVariants} className="mb-16">
        <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-lg p-10">
          <h2 className="text-3xl font-bold text-gray-900 dark:text-white mb-6 text-center">Why Your Support Matters</h2>
          <p className="text-base text-gray-700 dark:text-gray-300 leading-relaxed max-w-3xl mx-auto text-center mb-4">
            We provide free, high-quality learning resources to students worldwide. Every contribution helps us
            cover hosting, produce more content, and keep the site fast and secure.
          </p>
          <p className="text-base text-gray-700 dark:text-gray-300 leading-relaxed max-w-3xl mx-auto text-center">
            Even a small amount goes a long way.
          </p>
        </div>
      </motion.section>

      {/* How Donations Are Used */}
      <motion.section variants={itemVariants} className="mb-16">
        <h2 className="text-3xl font-bold text-center text-gray-900 dark:text-white mb-12">Where Your Support Goes</h2>
        <div className="grid md:grid-cols-3 gap-8">
          {[
            {
              icon: <Server className="w-8 h-8" />,
              title: "Server & Hosting",
              description: "Keeping the platform fast, reliable, and available 24/7 across the world.",
              color: "bg-blue-600"
            },
            {
              icon: <LibraryBig className="w-8 h-8" />,
              title: "Content Creation",
              description: "Producing high-quality videos, notes, and interactive learning materials.",
              color: "bg-teal-600"
            },
            {
              icon: <Code className="w-8 h-8" />,
              title: "Platform Development",
              description: "Improving features and experience, and building what comes next.",
              color: "bg-purple-600"
            }
          ].map((usage, index) => (
            <motion.div
              key={index}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.3 + index * 0.1 }}
              className="bg-white dark:bg-gray-800 rounded-xl shadow-lg p-8 hover:shadow-xl transition-shadow duration-200"
            >
              <div className={`w-16 h-16 ${usage.color} rounded-xl flex items-center justify-center text-white mb-6`}>
                {usage.icon}
              </div>
              <h3 className="text-xl font-bold text-gray-900 dark:text-white mb-4">{usage.title}</h3>
              <p className="text-gray-600 leading-relaxed dark:text-gray-300">{usage.description}</p>
            </motion.div>
          ))}
        </div>
      </motion.section>

      {/* Support Action */}
      <motion.section variants={itemVariants} className="text-center">
        <h2 className="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-white mb-3">Ready to support us?</h2>
        <p className="text-gray-600 dark:text-gray-300 mb-8 max-w-xl mx-auto">
          Every form of support — financial or otherwise — helps Learnmates grow. Thank you.
        </p>
        <a
          href="https://buymeacoffee.com/learnmates"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center px-8 py-4 bg-yellow-400 hover:bg-yellow-500 text-gray-900 rounded-lg font-medium shadow-lg transition-colors duration-200"
        >
          <Coffee className="w-6 h-6 mr-3" />
          Buy me a coffee
        </a>
        <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-4 sm:gap-6 text-sm">
          <Link to="/contribute" className="text-blue-600 dark:text-blue-400 font-medium hover:underline">
            Contribute content
          </Link>
          <span className="hidden sm:inline text-gray-300 dark:text-gray-600">•</span>
          <button
            onClick={() => navigator.clipboard?.writeText('https://learnmates.org')}
            className="text-blue-600 dark:text-blue-400 font-medium hover:underline"
          >
            Share Learnmates
          </button>
        </div>
      </motion.section>

    </motion.div>
    </div>
  );
};

export default Donate;
