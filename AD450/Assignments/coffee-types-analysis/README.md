Part 1 – Data Aggregation

    Load the production dataset into a Pandas DataFrame.

    Filter and group the data by coffee variety type across the 30-year timeline (from 1990 to 2020).

    Summarize your metrics to isolate the total cumulative production volumes for each coffee type per year (e.g., Robusta, Arabica, Arabica/Robusta, Robusta/Arabica). Your temporary intermediate structure should look similar to this layout:

	                    1990_1991 	1991_1992 	... 	2018_2019 	2019_2020
    Robusta 	        value 	    value 	    ... 	value 	    value
    Arabica 	        value 	    value 	    ... 	value 	    value
    Arabica/Robusta 	value 	    value 	    ... 	value 	    value
    Robusta/Arabica 	value 	    value 	    ... 	value 	    value

 
Part 2 – Data Transformation

    In order to evaluate how individual variety vectors track against one another over time, transpose your aggregated table using the .T attribute in Pandas.

    This transformation rotates the matrix axes so that coffee types become the row indices and chronological years fill the column spaces.

	            Robusta 	Arabica 	Arabica/Robusta 	Robusta/Arabica
    1990_1991 	value 	    value 	    value 	            value
    1991_1992 	value 	    value 	    value 	            value
    ... 	... 	        ... 	    ... 	            ...
    2018_2019 	value 	    value 	    value 	            value
    2019_2020 	value 	    value 	    value 	            value

 
Part 3 – Correlation Analysis

    Apply the .corr() method to your dataset to compute the underlying Pearson correlation coefficient matrix between the varying coffee categories.

    Display the final output matrix clearly in your notebook.

    (Optional but highly recommended): Use sns.heatmap() from the Seaborn library to build an annotated visual graph of your resulting coefficients.

	Robusta 	Arabica 	Arabica/Robusta 	Robusta/Arabica
    Robusta 	1.00 	coef 	coef 	coef
    Arabica 	coef 	1.00 	coef 	coef
    Arabica/Robusta 	coef 	coef 	1.00 	coef
    Robusta/Arabica 	coef 	coef 	coef 	1.00

 
Part 4 – Statistical Reflection Questions

In a final Markdown cell inside your notebook, write detailed answers to the following analytical prompts:

    Strongest Production Pair: Examine your calculated correlation matrix. Which two coffee types share the strongest positive correlation in production volumes across the 30-year span? What does this tight relationship imply about their agricultural cultivation or international market demand trends?

    Weakest Production Pair: Identify the two coffee classifications displaying the weakest correlation (closest to 0). Discuss potential real-world reasons for this lack of convergence, such as variations in regional weather tolerances, pest resistances, or localized farming infrastructure constraints.
